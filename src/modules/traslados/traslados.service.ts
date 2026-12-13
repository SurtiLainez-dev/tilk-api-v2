import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'node:crypto';
import {
  leerVideo,
  iniciarVideo,
  parteVideo,
  cancelarVideo,
  completarVideo,
} from './videos.js';
import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { SpacesService } from '../spaces/spaces.service.js';
import {
  Traslado,
  Linea,
  Evidencia,
  Evento,
} from '../../database/entities/traslados-internos.entity.js';
import { clave, exigir, comprobarSerie, columna, mover } from './inventario.js';
import {
  autorizar,
  avanzar,
  columnaTablero,
  retorno,
  validarFoto,
  type Datos,
} from './flujo.js';

const hoy = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Tegucigalpa' }).format(
    new Date(),
  );
const personas = `SELECT u.id,u.usuario,c.sucursal_id,im.\`key\` modulo FROM users u JOIN colaboradors c ON c.id=u.colaborador_id
 JOIN inicio_modulo_users p ON p.user_id=u.id AND p.active=1 JOIN inicio_modulos im ON im.id=p.inicio_modulo_id
 WHERE u.estado=1 AND im.\`key\` IN ('logistica_driver','logistica')`;
@Injectable()
export class TrasladosService {
  constructor(
    private db: DataSource,
    private permisos: PermisosService,
    private spaces: SpacesService,
  ) {}
  async acceso(autor: string, panel: string) {
    exigir(
      ['logistica_admin', 'logistica_driver', 'logistica'].includes(panel),
      'Panel desconocido',
    );
    await this.permisos.verificarAccesoModulo(autor, panel);
    const [u] = await this.db.query(
      'SELECT c.sucursal_id FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id WHERE u.id=? AND u.estado=1',
      [autor],
    );
    if (!u) throw new ForbiddenException();
    return { autor, panel, sucursal: String(u.sucursal_id || 0) };
  }
  async leer(autor: string, panel: string, id?: string) {
    const { sucursal } = await this.acceso(autor, panel);
    const admin = panel === 'logistica_admin';
    const q = this.db.getRepository(Traslado).createQueryBuilder('t');
    if (panel === 'logistica_driver') q.where('t.conductor=:autor', { autor });
    if (panel === 'logistica')
      q.where(
        '(t.origen=:sucursal OR t.destino=:sucursal OR t.envia=:autor OR t.recibe=:autor)',
        { sucursal, autor },
      );
    if (id) q.andWhere('t.id=:id', { id: clave(id) });
    const ordenes = await q.orderBy('t.actualizado', 'DESC').getMany();
    if (!id)
      return {
        autor,
        hoy: hoy(),
        ordenes: ordenes.map((t) => ({
          ...t,
          columna: columnaTablero(t, hoy()),
        })),
        sucursales: await this.db.query(
          'SELECT id,nombre FROM sucursals ORDER BY nombre',
        ),
        personal: admin ? await this.db.query(personas) : [],
      };
    const t = ordenes[0];
    if (!t) throw new NotFoundException();
    const fotos = await this.db.manager.findBy(Evidencia, { traslado: id });
    const [responsables] = await this.db.query(
      'SELECT e.usuario emisor,c.usuario driver,r.usuario receptor FROM users e JOIN users c ON c.id=? JOIN users r ON r.id=? WHERE e.id=?',
      [t.conductor, t.recibe, t.envia],
    );
    return {
      ...t,
      ...responsables,
      lineas: await this.db.query(
        'SELECT l.*,a.nombre_articulo nombre,a.codigo_sistema codigo FROM traslado_lineas l JOIN articulos a ON a.id=l.articulo WHERE l.traslado=? ORDER BY l.id',
        [id],
      ),
      historial: await this.db.manager.find(Evento, {
        where: { traslado: id },
        order: { id: 'ASC' },
      }),
      fotos: await Promise.all(
        fotos.map(async ({ ruta, ...f }) => ({
          ...f,
          url: await this.spaces.generarUrlFirmada(ruta, 900),
        })),
      ),
    };
  }
  async catalogos(autor: string) {
    await this.acceso(autor, 'logistica_admin');
    const [sucursales, motivos] = await Promise.all([
      this.db.query('SELECT id,nombre FROM sucursals ORDER BY nombre'),
      this.db.query(
        "SELECT id,motivo FROM motivo_traslados WHERE TRIM(motivo) <> '' ORDER BY motivo,id",
      ),
    ]);
    return { sucursales, motivos };
  }
  async inventario(autor: string, origen: string) {
    await this.acceso(autor, 'logistica_admin');
    const id = clave(origen);
    const [stock, unidades] = await Promise.all([
      this.db.query(
        `SELECT a.id articulo,a.codigo_sistema codigo,a.nombre_articulo nombre,a.is_motocicleta moto,
        s.stock_actual,s.stock_consignado,s.stock_reingreso
        FROM stock_articulos s JOIN articulos a ON a.id=s.articulo_id
        WHERE s.sucursal_id=? AND (s.stock_actual>0 OR s.stock_consignado>0 OR s.stock_reingreso>0)
        ORDER BY a.nombre_articulo,a.id`,
        [id],
      ),
      this.db.query(
        `SELECT r.articulo_id articulo,r.id remision,r.estado_articulo_id estado,r.serie_sistema,r.serie_fabricante,
        m.id motocicleta,m.motor,m.chasis,m.placa,m.color,m.anio,m.cilindraje
        FROM remision_articulos r LEFT JOIN motocicletas m ON m.id=(
          SELECT MIN(mo.id) FROM motocicletas mo WHERE mo.remision_articulo_id=r.id)
        WHERE r.sucursal_id=? AND r.estado_articulo_id IN (1,2,3)
        AND NOT EXISTS (SELECT 1 FROM traslado_lineas l WHERE l.en_transito=r.id)
        ORDER BY r.id`,
        [id],
      ),
    ]);
    return { stock, unidades };
  }
  async buscar(autor: string, origen: string, buscar: string) {
    await this.acceso(autor, 'logistica_admin');
    exigir(
      typeof buscar === 'string' && buscar.trim().length >= 2,
      'Escribe al menos dos caracteres',
    );
    const term = '%' + buscar.trim() + '%';
    return this.db.query(
      `SELECT a.id articulo,a.codigo_sistema codigo,a.nombre_articulo nombre,s.stock_actual,s.stock_consignado,s.stock_reingreso,
 r.id remision,r.serie_sistema,r.serie_fabricante,e.estado
 FROM stock_articulos s JOIN articulos a ON a.id=s.articulo_id
 CROSS JOIN (SELECT 1 estado UNION ALL SELECT 2 UNION ALL SELECT 3) e
 LEFT JOIN remision_articulos r ON r.articulo_id=a.id AND r.sucursal_id=s.sucursal_id AND r.estado_articulo_id=e.estado
 WHERE s.sucursal_id=? AND (a.nombre_articulo LIKE ? OR a.codigo_sistema LIKE ? OR r.serie_sistema LIKE ? OR r.serie_fabricante LIKE ?)
 AND CASE e.estado WHEN 1 THEN s.stock_actual WHEN 2 THEN s.stock_consignado ELSE s.stock_reingreso END > 0
 AND NOT EXISTS (SELECT 1 FROM traslado_lineas l WHERE l.en_transito=r.id)
 ORDER BY a.id,r.id LIMIT 100`,
      [clave(origen), term, term, term, term],
    );
  }
  private async guardar(
    m: EntityManager,
    t: Traslado,
    autor: string,
    accion: string,
  ) {
    t.actualizado = new Date();
    await m.save(t);
    await m.insert(Evento, {
      traslado: t.id,
      autor,
      accion,
      creado: new Date(),
    });
  }
  async crear(autor: string, d: Datos) {
    await this.acceso(autor, 'logistica_admin');
    exigir(
      d.motivo_traslado_id,
      'Selecciona un motivo del catálogo de traslados',
    );
    const motivoId = clave(d.motivo_traslado_id);
    const origen = clave(d.origen),
      destino = clave(d.destino),
      items = d.lineas;
    exigir(
      Array.isArray(items) && items.length && items.length <= 200,
      'Agrega de 1 a 200 líneas',
    );
    return this.db.transaction(async (m) => {
      exigir(
        (
          await m.query('SELECT id FROM sucursals WHERE id IN (?,?)', [
            origen,
            destino,
          ])
        ).length === 2,
        'Selecciona dos sucursales distintas',
      );
      const [motivo] = await m.query(
        "SELECT motivo FROM motivo_traslados WHERE id=? AND TRIM(motivo) <> ''",
        [motivoId],
      );
      exigir(
        motivo,
        'El motivo elegido ya no está disponible. Actualiza el catálogo.',
      );
      const t = m.create(Traslado, {
        origen,
        destino,
        creador: autor,
        motivo_traslado_id: motivoId,
        motivo: motivo.motivo,
        fase: 'espera',
        creado: new Date(),
      });
      await this.guardar(m, t, autor, 'crear');
      const totales = new Map<string, number>(),
        sinSerie = new Map<string, number>(),
        series = new Set<string>();
      for (const x of items) {
        const articulo = clave(x?.articulo),
          estado = Number(clave(x.estado)),
          cantidad = Number(clave(x.cantidad)),
          remision = x.remision ? clave(x.remision) : null;
        const campo = columna(estado);
        const [s] = await m.query(
          'SELECT s.*,a.is_motocicleta FROM stock_articulos s JOIN articulos a ON a.id=s.articulo_id WHERE s.articulo_id=? AND s.sucursal_id=? FOR UPDATE',
          [articulo, origen],
        );
        const k = articulo + '-' + estado,
          total = (totales.get(k) || 0) + cantidad;
        exigir(s && total <= s[campo], 'Stock insuficiente en origen');
        totales.set(k, total);
        const l = m.create(Linea, {
          traslado: t.id,
          articulo,
          estado,
          cantidad,
          remision,
        });
        if (remision) {
          exigir(!series.has(remision), 'Serie repetida');
          series.add(remision);
          await comprobarSerie(m, l, origen);
          if (Number(s.is_motocicleta)) {
            const [moto] = await m.query(
              'SELECT id FROM motocicletas WHERE remision_articulo_id=? LIMIT 1',
              [remision],
            );
            exigir(moto, 'Selecciona una motocicleta disponible');
          }
        } else {
          exigir(
            !Number(s.is_motocicleta) && estado !== 3,
            'Selecciona una unidad para motos y reingresos',
          );
          const [r] = await m.query(
            `SELECT COUNT(*) n FROM remision_articulos r WHERE sucursal_id=? AND articulo_id=? AND estado_articulo_id=?
            AND NOT EXISTS (SELECT 1 FROM traslado_lineas l WHERE l.en_transito=r.id)`,
            [origen, articulo, estado],
          );
          const libres = (sinSerie.get(k) || 0) + cantidad;
          exigir(
            libres <= Number(s[campo]) - Number(r.n),
            'Cantidad sin serie superior a la disponible',
          );
          sinSerie.set(k, libres);
        }
        await m.insert(Linea, l);
      }
      return { id: t.id };
    });
  }
  private async guia(m: EntityManager, t: Traslado, d: Datos) {
    const fecha = d.fecha;
    exigir(
      typeof fecha === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
        fecha >= hoy() &&
        Number.isFinite(Date.parse(fecha)) &&
        new Date(fecha).toISOString().startsWith(fecha),
      'Fecha de salida inválida',
    );
    const envia = clave(d.envia),
      recibe = clave(d.recibe),
      conductor = clave(d.conductor);
    const lista = await m.query(personas);
    const valido = (id: string, s?: string) =>
      lista.some(
        (u: any) =>
          String(u.id) === id &&
          (s
            ? u.modulo === 'logistica' && String(u.sucursal_id) === s
            : u.modulo === 'logistica_driver'),
      );
    exigir(
      valido(envia, t.origen) &&
        valido(recibe, t.destino) &&
        valido(conductor) &&
        conductor !== envia &&
        conductor !== recibe,
      'Revisa los responsables y sus permisos',
    );
    Object.assign(t, { envia, recibe, conductor, fecha, fase: 'guia' });
  }
  async cambiar(
    autor: string,
    id: string,
    accion: string,
    d: Datos,
    file?: Express.Multer.File,
  ) {
    const panel =
      accion === 'guia'
        ? 'logistica_admin'
        : ['revisar', 'cerrar'].includes(accion) ||
            (accion === 'foto' &&
              ['revision', 'selfie'].includes(String(d.tipo)))
          ? 'logistica'
          : 'logistica_driver';
    await this.acceso(autor, panel);
    if (accion === 'video-parte' || accion === 'video-cancelar') {
      const sesion = leerVideo(d.token, autor, clave(id));
      return accion === 'video-parte'
        ? parteVideo(this.spaces, sesion, Number(d.numero), file)
        : cancelarVideo(this.spaces, sesion);
    }
    let subida: string | undefined;
    try {
      return await this.db.transaction('READ COMMITTED', async (m) => {
        const t = await m.findOne(Traslado, {
          where: { id: clave(id) },
          lock: { mode: 'pessimistic_write' },
        });
        if (!t) throw new NotFoundException();
        if (panel === 'logistica_admin') {
          exigir(t.fase === 'espera', 'La guía ya existe');
          await this.guia(m, t, d);
        } else {
          autorizar(t, autor, panel === 'logistica');
          const ls = await m.find(Linea, {
            where: { traslado: id },
            order: { articulo: 'ASC', id: 'ASC' },
          });
          if (accion === 'video-iniciar' || accion === 'video-completar') {
            const sesion =
              accion === 'video-completar'
                ? leerVideo(d.token, autor, id)
                : null;
            const linea = sesion?.linea ?? clave(d.linea);
            validarFoto(
              t,
              'entrega',
              ls.find((x) => x.id === linea),
              true,
            );
            if (!sesion) return iniciarVideo(this.spaces, autor, id, linea, d);
            await completarVideo(this.spaces, sesion);
            subida = sesion.ruta;
            await m.insert(Evidencia, {
              traslado: id,
              linea,
              autor,
              tipo: 'entrega',
              ruta: subida,
              video: 1,
              creado: new Date(),
            });
          } else if (accion === 'foto') {
            exigir(
              file?.size && typeof d.tipo === 'string',
              'Adjunta una evidencia',
            );
            const l = d.linea
              ? ls.find((x) => x.id === clave(d.linea))
              : undefined;
            exigir(
              file.mimetype.startsWith('image/'),
              'Los videos deben subirse por partes',
            );
            validarFoto(t, d.tipo, l, false);
            if (d.tipo === 'selfie') {
              exigir(
                ls.every((x) => !x.llevar || x.devolver != null),
                'Completa la revisión antes de tomar la selfie',
              );
            }
            const b = file.buffer;
            const mime =
              b.subarray(0, 3).toString('hex') === 'ffd8ff'
                ? 'image/jpeg'
                : b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
                  ? 'image/png'
                  : b.toString('ascii', 0, 4) === 'RIFF' &&
                      b.toString('ascii', 8, 12) === 'WEBP'
                    ? 'image/webp'
                    : '';
            exigir(mime, 'Selecciona una foto JPG, PNG o WebP');
            const ruta = 'traslados/' + id + '/' + randomUUID();
            await this.spaces.getCliente().send(
              new PutObjectCommand({
                Bucket: this.spaces.getBucket(),
                Key: ruta,
                Body: b,
                ContentType: mime,
                ACL: 'private',
              }),
            );
            subida = ruta;
            await m.insert(Evidencia, {
              traslado: id,
              linea: l?.id ?? null,
              autor,
              tipo: d.tipo,
              video: 0,
              ruta,
              creado: new Date(),
            });
          } else {
            const fotos = await m.findBy(Evidencia, { traslado: id });
            const linea = avanzar(t, ls, fotos, accion, d, hoy());
            if (linea) await m.save(linea);
            if (accion === 'salir' || accion === 'cerrar') {
              const viajan = ls.filter((l) => l.llevar);
              if (accion === 'salir' && t.retorno_de) {
                await m.update(
                  Linea,
                  { traslado: id, llevar: 0 },
                  { en_transito: null },
                );
              }
              await mover(m, t, viajan, autor, accion === 'cerrar');
              const devueltas = viajan.filter((l) => l.devolver);
              if (accion === 'cerrar' && devueltas.length) {
                const r = m.create(Traslado, {
                  ...retorno(t, autor, hoy()),
                  creado: new Date(),
                });
                await this.guardar(m, r, autor, 'retorno');
                for (const {
                  articulo,
                  cantidad,
                  estado,
                  remision,
                  serie,
                } of devueltas)
                  await m.insert(Linea, {
                    traslado: r.id,
                    en_transito: remision,
                    articulo,
                    cantidad,
                    estado,
                    remision,
                    serie,
                  });
              }
            }
          }
        }
        await this.guardar(m, t, autor, accion);
        return { id, fase: t.fase };
      });
    } catch (e) {
      if (subida)
        await this.spaces
          .getCliente()
          .send(
            new DeleteObjectCommand({
              Bucket: this.spaces.getBucket(),
              Key: subida,
            }),
          )
          .catch(() => undefined);
      throw e;
    }
  }
}
