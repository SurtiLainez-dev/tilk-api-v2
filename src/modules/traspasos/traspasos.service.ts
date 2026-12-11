import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '../../auth/auth.service.js';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';

import { recibido, enviado, enviadoNotario, espera, alIp, completado, paraEntrega, entregado,
    requierenMotivo, transiciones, seguimiento, flujo } from './traspasos-flujo.js';

const fechasCaso: Record<string, string> = {
    [enviado]: 'fecha_enviado', [alIp]: 'fecha_enviado_ip',
    [paraEntrega]: 'fecha_recibido', [entregado]: 'fecha_entregado',
};
const etapasLote = [
    { anterior: recibido, siguiente: enviado, fecha: 'fecha_enviado_bufete' },
    { anterior: enviado, siguiente: enviadoNotario, fecha: 'fecha_enviado_notario' },
    { anterior: enviadoNotario, siguiente: espera, fecha: 'fecha_retornado_bufete' },
    { anterior: espera, siguiente: alIp, fecha: 'fecha_enviado_ip' },
    { anterior: alIp, siguiente: completado, fecha: 'fecha_recibida' },
];
type LoteCaso = { estado_miembro?: string | null; fecha_enviado_bufete?: string | null; fecha_retornado_bufete?: string | null;
    fecha_enviado_ip_lote?: string | null; fecha_inscrita_ip?: string | null; fecha_recibida?: string | null };
const datosLoteCaso = `b.estado estado_miembro,l.fecha_enviado_bufete,l.fecha_retornado_bufete,
    l.fecha_enviado_ip fecha_enviado_ip_lote,l.fecha_inscrita_ip,l.fecha_recibida`;
const ultimoLoteCaso = `LEFT JOIN proceso_traspaso_lote_cuerpos b ON b.id=(
    SELECT miembro.id FROM proceso_traspaso_lote_cuerpos miembro
    WHERE miembro.proceso_traspaso_id=p.id ORDER BY miembro.id DESC LIMIT 1
) LEFT JOIN proceso_traspaso_lotes l ON l.id=b.proceso_traspaso_lotes_id`;

function estadoOperativo(estado: string, lote: LoteCaso) {
    // Los lotes antiguos podían avanzar sin actualizar el estado del expediente.
    if (!['CASO ENVIADO', 'CASO RETORNADO EXITOSAMENTE', 'CASO ENVIADO AL IP'].includes(estado)) return estado;
    if (lote.estado_miembro === 'RECHAZADA') return 'RECHAZADO';
    if (estado === 'CASO ENVIADO') return enviado;
    if (lote.fecha_recibida && lote.estado_miembro === 'OK') return completado;
    if (estado === 'CASO ENVIADO AL IP' || lote.fecha_enviado_ip_lote || lote.fecha_inscrita_ip) return alIp;
    return espera;
}

type CasoFila = { id: string; estado: string };
type LoteFila = {
    id: string; cod: string;
    fecha_enviado_bufete: string | null; fecha_enviado_notario: string | null; fecha_retornado_bufete: string | null;
    fecha_enviado_ip: string | null; fecha_inscrita_ip: string | null; fecha_recibida: string | null;
};
type Miembro = { id: string; proceso_traspaso_id: string; estado: string; estado_caso: string };
function id(valor: unknown) {
    const dato = typeof valor === 'number' && Number.isSafeInteger(valor) ? String(valor) : valor;
    if (typeof dato !== 'string' || !/^[1-9]\d{0,19}$/.test(dato)) throw new BadRequestException('Identificador inválido.');
    return dato;
}
function texto(valor: unknown, maximo: number) {
    if (valor == null) return '';
    if (typeof valor !== 'string' || valor.trim().length > maximo) throw new BadRequestException('El comentario excede el tamaño permitido.');
    return valor.trim();
}

@Injectable()
export class TraspasosService {
    private readonly logger = new Logger(TraspasosService.name);
    constructor(private readonly db: DataSource) {}

    private async consultarCasos(condicion: string, valores: string[], detalle = false) {
        const filas = await this.db.query<Array<Record<string, any> & { id: string; venta_id: string; motocicleta_id: string }>>(`
            SELECT ${detalle ? 'p.*,' : 'p.cod,p.uuid,p.estado,p.nombre_solicitante,p.created_at,p.updated_at,'}
                   ${datosLoteCaso},CAST(p.id AS CHAR) id,CAST(p.venta_id AS CHAR) venta_id,CAST(p.motocicleta_id AS CHAR) motocicleta_id,
                   v.cod venta_cod,v.total venta_total,v.saldo_actual,v.slug venta_slug,
                   s.nombre sucursal,c.nombres,c.apellidos,c.identidad,c.fecha_nacimiento,
                   m.placa,m.chasis,m.motor,m.color,m.anio,m.cilindraje,
                   CAST(ra.id AS CHAR) remision_id,a.modelo,a.nombre_articulo,ma.nombre marca,sf.nombre subfamilia,
                   co.nombre colonia,ci.nombres ciudad,mu.nombre municipio,d.nombre departamento
            FROM proceso_traspasos p
            ${ultimoLoteCaso}
            LEFT JOIN ventas v ON v.id=p.venta_id
            LEFT JOIN sucursals s ON s.id=v.sucursal_id
            LEFT JOIN clientes c ON c.id=v.cliente_id
            LEFT JOIN motocicletas m ON m.id=p.motocicleta_id
            LEFT JOIN remision_articulos ra ON ra.id=m.remision_articulo_id
            LEFT JOIN articulos a ON a.id=ra.articulo_id
            LEFT JOIN marcas ma ON ma.id=a.marca_id
            LEFT JOIN sub_familia_articulos sf ON sf.id=a.sub_familia_articulo_id
            LEFT JOIN colonias co ON co.id=p.colonia_id
            LEFT JOIN ciudades ci ON ci.id=co.ciudade_id
            LEFT JOIN municipios mu ON mu.id=ci.municipio_id
            LEFT JOIN departamentos d ON d.id=mu.departamento_id
            WHERE ${condicion} ORDER BY p.id DESC
        `, valores);
        return filas.map(({ venta_cod, venta_total, saldo_actual, venta_slug, sucursal, nombres, apellidos, identidad, fecha_nacimiento,
            placa, chasis, motor, color, anio, cilindraje, remision_id, modelo, nombre_articulo, marca, subfamilia,
            colonia, ciudad, municipio, departamento, estado_miembro, fecha_enviado_bufete, fecha_retornado_bufete,
            fecha_enviado_ip_lote, fecha_inscrita_ip, fecha_recibida, ...caso }) => ({
            ...caso,
            estado: estadoOperativo(String(caso.estado), { estado_miembro, fecha_enviado_bufete, fecha_retornado_bufete,
                fecha_enviado_ip_lote, fecha_inscrita_ip, fecha_recibida }),
            venta: { id: caso.venta_id, cod: venta_cod, total: venta_total, saldo_actual, slug: venta_slug,
                sucursal: { nombre: sucursal }, cliente: { nombres, apellidos, identidad, fecha_nacimiento } },
            motocicleta: { id: caso.motocicleta_id, placa, chasis, motor, color, anio, cilindraje,
                remision_articulo: { id: remision_id, articulo: { modelo, nombre_articulo, marca: { nombre: marca },
                    sub_familia_articulo: { nombre: subfamilia } } } },
            colonia: colonia ? { nombre: colonia, ciudade: { nombres: ciudad, municipio: { nombre: municipio,
                departamento: { nombre: departamento } } } } : null,
        }));
    }

    async listar() {
        return { traspasos: await this.consultarCasos('1=1', []) };
    }

    async detalle(uuid: string) {
        if (!/^[a-f0-9-]{36}$/i.test(uuid)) throw new NotFoundException('Expediente no encontrado.');
        const [caso] = await this.consultarCasos('p.uuid=?', [uuid], true);
        if (!caso) throw new NotFoundException('Expediente no encontrado.');
        const [comentarios, facturas, movimientos] = await Promise.all([
            this.db.query('SELECT CAST(id AS CHAR) id,user,comentario,created_at FROM proceso_traspaso_comentarios WHERE proceso_traspaso_id=? ORDER BY id', [caso.id]),
            this.db.query('SELECT CAST(id AS CHAR) id,total FROM factura_ventas WHERE venta_id=? ORDER BY id', [caso.venta.id]),
            this.db.query('SELECT CAST(id AS CHAR) id,estado_anterior,estado_nuevo,usuario,motivo,ocurrido_at FROM proceso_traspaso_movimientos WHERE proceso_traspaso_id=? ORDER BY id DESC', [caso.id]),
        ]);
        return { traspaso: { ...caso, seguimiento: seguimiento(caso.estado), movimientos,
            proceso_traspaso_comentarios: comentarios, venta: { ...caso.venta, factura_ventas: facturas } } };
    }

    private estadoLote(lote: LoteFila) {
        if (lote.fecha_recibida) return 'RECIBIDO';
        if (lote.fecha_inscrita_ip) return 'INSCRITO EN IP';
        if (lote.fecha_enviado_ip) return 'ENVIADO AL IP';
        if (lote.fecha_retornado_bufete) return 'RETORNADO BUFETE';
        if (lote.fecha_enviado_notario) return enviadoNotario;
        return lote.fecha_enviado_bufete ? 'ENVIADO BUFETE' : 'CREADO';
    }

    private encabezados(gestor: EntityManager, loteId?: string) {
        return gestor.query<LoteFila[]>(`SELECT l.*,CAST(l.id AS CHAR) id,
            DATE_FORMAT(l.fecha_enviado_bufete,'%Y-%m-%d') fecha_enviado_bufete,
            DATE_FORMAT(l.fecha_enviado_notario,'%Y-%m-%d') fecha_enviado_notario,
            DATE_FORMAT(l.fecha_retornado_bufete,'%Y-%m-%d') fecha_retornado_bufete,
            DATE_FORMAT(l.fecha_enviado_ip,'%Y-%m-%d') fecha_enviado_ip,
            DATE_FORMAT(l.fecha_inscrita_ip,'%Y-%m-%d') fecha_inscrita_ip,
            DATE_FORMAT(l.fecha_recibida,'%Y-%m-%d') fecha_recibida
            FROM proceso_traspaso_lotes l ${loteId ? 'WHERE l.id=?' : ''} ORDER BY l.id DESC`, loteId ? [loteId] : []);
    }

    async lotes() {
        const [lotes, miembros] = await Promise.all([
            this.encabezados(this.db.manager),
            this.db.query(`SELECT CAST(b.id AS CHAR) id,CAST(b.proceso_traspaso_lotes_id AS CHAR) lote_id,
                CAST(b.proceso_traspaso_id AS CHAR) proceso_traspaso_id,b.estado,p.uuid,p.cod,p.estado estado_caso
                FROM proceso_traspaso_lote_cuerpos b JOIN proceso_traspasos p ON p.id=b.proceso_traspaso_id ORDER BY b.id`),
        ]);
        const grupos = new Map<string, typeof miembros>();
        for (const { lote_id, uuid, cod, estado_caso, ...miembro } of miembros) {
            const cuerpos = grupos.get(lote_id) ?? [];
            cuerpos.push({ ...miembro, traspaso: { id: miembro.proceso_traspaso_id, uuid, cod, estado: estado_caso } });
            grupos.set(lote_id, cuerpos);
        }
        return { ok: true, lotes: lotes.map(lote => {
            const cuerpos = grupos.get(lote.id) ?? [];
            return { ...lote, cantidad: cuerpos.length, estado_lote: this.estadoLote(lote), cuerpos };
        }) };
    }

    async lote(valor: unknown) {
        const loteId = id(valor);
        const [lote] = await this.encabezados(this.db.manager, loteId);
        if (!lote) throw new NotFoundException('Lote no encontrado.');
        const [miembros, casos, facturas] = await Promise.all([
            this.db.query<Miembro[]>(`SELECT CAST(id AS CHAR) id,CAST(proceso_traspaso_id AS CHAR) proceso_traspaso_id,estado
                FROM proceso_traspaso_lote_cuerpos WHERE proceso_traspaso_lotes_id=? ORDER BY id`, [loteId]),
            this.consultarCasos('EXISTS (SELECT 1 FROM proceso_traspaso_lote_cuerpos b WHERE b.proceso_traspaso_id=p.id AND b.proceso_traspaso_lotes_id=?)', [loteId], true),
            this.db.query<Array<{ venta_id: string; total: number }>>(`SELECT CAST(f.venta_id AS CHAR) venta_id,f.total FROM factura_ventas f WHERE EXISTS
                (SELECT 1 FROM proceso_traspaso_lote_cuerpos b JOIN proceso_traspasos p ON p.id=b.proceso_traspaso_id
                 WHERE p.venta_id=f.venta_id AND b.proceso_traspaso_lotes_id=?) ORDER BY f.id`, [loteId]),
        ]);
        const porCaso = new Map(casos.map(caso => [caso.id, { ...caso, venta: { ...caso.venta,
            factura_ventas: facturas.filter(factura => factura.venta_id === caso.venta.id) } }]));
        const cuerpos = miembros.map(miembro => ({ ...miembro, traspaso: porCaso.get(miembro.proceso_traspaso_id) }));
        return { ok: true, lote: { ...lote, cantidad: cuerpos.length, estado_lote: this.estadoLote(lote), cuerpos } };
    }

    async crear(datos: Record<string, unknown>) {
        if (!Array.isArray(datos?.traspasos) || !datos.traspasos.length || datos.traspasos.length > 500) {
            throw new BadRequestException('Selecciona entre 1 y 500 expedientes.');
        }
        const ids = [...new Set(datos.traspasos.map(id))];
        const comentario = texto(datos.comentario, 255);
        const anio = fechaHonduras().fecha.slice(0, 4);
        const prefijo = `LOTE-TRS-${anio}-`;
        const runner = this.db.createQueryRunner();
        await runner.connect();
        let bloqueo = false;
        let loteId: string;
        try {
            const [lock] = await runner.query('SELECT GET_LOCK(?, 5) adquirido', [`tilk:traspasos:${anio}`]);
            bloqueo = Number(lock.adquirido) === 1;
            if (!bloqueo) throw new ConflictException('Otro lote se está creando. Intenta nuevamente.');
            await runner.startTransaction();
            const placeholders = ids.map(() => '?').join(',');
            const filas = await runner.manager.query<CasoFila[]>(`SELECT CAST(id AS CHAR) id,estado FROM proceso_traspasos
                WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`, ids);
            if (filas.length !== ids.length || filas.some(fila => fila.estado !== recibido)) throw new ConflictException('Uno o más casos ya no están listos para lote.');
            const [asignado] = await runner.query(`SELECT id FROM proceso_traspaso_lote_cuerpos WHERE proceso_traspaso_id IN (${placeholders}) AND estado<>'RECHAZADA' LIMIT 1`, ids);
            if (asignado) throw new ConflictException('Uno o más expedientes ya pertenecen a un lote.');
            const [ultimo] = await runner.query(`SELECT MAX(CAST(SUBSTRING_INDEX(cod,'-',-1) AS UNSIGNED)) numero
                FROM proceso_traspaso_lotes WHERE cod LIKE ?`, [prefijo + '%']);
            const codigo = prefijo + String(Number(ultimo.numero ?? 0) + 1).padStart(4, '0');
            await runner.query(`INSERT INTO proceso_traspaso_lotes (cod,comentario,created_at,updated_at)
                VALUES (?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, [codigo, comentario || null]);
            const [insertado] = await runner.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            loteId = insertado.id;
            // ENVIADA es el estado heredado de membresía. El envío se determina por la fecha del lote y el estado del caso.
            await runner.query(`INSERT INTO proceso_traspaso_lote_cuerpos
                (proceso_traspaso_lotes_id,proceso_traspaso_id,estado,created_at,updated_at)
                VALUES ${ids.map(() => "(?,?,'ENVIADA',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").join(',')}`, ids.flatMap(casoId => [loteId, casoId]));
            await runner.commitTransaction();
        } catch (error) {
            if (runner.isTransactionActive) await runner.rollbackTransaction();
            throw error;
        } finally {
            try { if (bloqueo) await runner.query('SELECT RELEASE_LOCK(?)', [`tilk:traspasos:${anio}`]); }
            finally { await runner.release(); }
        }
        return this.lote(loteId);
    }

    private async registrar(gestor: EntityManager, caso: CasoFila, siguiente: string, comentario: string, usuario: AuthenticatedUser) {
        const fecha = fechasCaso[siguiente];
        await gestor.query(`UPDATE proceso_traspasos SET estado=?,updated_at=CURRENT_TIMESTAMP${fecha ? `,${fecha}=?` : ''} WHERE id=?`,
            [siguiente, ...(fecha ? [fechaHonduras().fecha] : []), caso.id]);
        await gestor.query(`INSERT INTO proceso_traspaso_movimientos
            (proceso_traspaso_id,estado_anterior,estado_nuevo,usuario,motivo)
            VALUES (?,?,?,?,?)`, [caso.id, caso.estado, siguiente, usuario.usuario, comentario || null]);
        await gestor.query(`INSERT INTO proceso_traspaso_comentarios (proceso_traspaso_id,user,comentario,created_at,updated_at)
            VALUES (?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, [caso.id, usuario.usuario, comentario || `Cambio de estado a ${siguiente}`]);
        await gestor.query(`INSERT INTO t_k_task_activities (task_id,project_id,user_id,accion,campo,valor_anterior,valor_nuevo,detalle,created_at,updated_at)
            SELECT id,project_id,?,'ACTIVIDAD_DETECTADA','estado',?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM t_k_tasks
            WHERE relacion_tabla='proceso_traspasos' AND relacion_id=?`,
            [usuario.id, caso.estado, siguiente, comentario || `Cambio de estado a ${siguiente}`, caso.id]);
    }

    async cambiar(datos: Record<string, unknown>, usuario: AuthenticatedUser) {
        const casoId = id(datos?.id);
        const siguiente = datos.estado;
        if (typeof siguiente !== 'string') throw new BadRequestException('Selecciona un estado.');
        const comentario = texto(datos.comentario, 2000);
        if (requierenMotivo.includes(siguiente) && !comentario) throw new BadRequestException('Indica el motivo de la devolución o del bloqueo.');
        const cambio = await this.db.transaction(async gestor => {
            const [caso] = await gestor.query<CasoFila[]>('SELECT CAST(id AS CHAR) id,estado FROM proceso_traspasos WHERE id=? FOR UPDATE', [casoId]);
            if (!caso) throw new NotFoundException('Expediente no encontrado.');
            if (caso.estado === siguiente) return false;
            const [loteCaso] = await gestor.query<LoteCaso[]>(`SELECT ${datosLoteCaso}
                FROM proceso_traspasos p ${ultimoLoteCaso} WHERE p.id=?`, [casoId]);
            const actual = estadoOperativo(caso.estado, loteCaso ?? {});
            if (!transiciones[actual]?.includes(siguiente)) throw new ConflictException('El expediente cambió de estado. Actualiza el tablero.');
            if (siguiente === enviado && [recibido, 'CREADO', 'REENVIADO'].includes(actual)) {
                const [lote] = await gestor.query("SELECT id FROM proceso_traspaso_lote_cuerpos WHERE proceso_traspaso_id=? AND estado<>'RECHAZADA' LIMIT 1", [casoId]);
                if (lote) throw new ConflictException('Registra el envío desde el lote.');
            }
            await this.registrar(gestor, { ...caso, estado: actual }, siguiente, comentario, usuario);
            if (siguiente.startsWith('NO PROCEDE') || siguiente === 'CREADO') {
                await gestor.query("UPDATE proceso_traspaso_lote_cuerpos SET estado='RECHAZADA',updated_at=CURRENT_TIMESTAMP WHERE proceso_traspaso_id=? AND estado='ENVIADA'", [casoId]);
            } else if (siguiente === completado) {
                await gestor.query("UPDATE proceso_traspaso_lote_cuerpos SET estado='OK',updated_at=CURRENT_TIMESTAMP WHERE proceso_traspaso_id=? AND estado='ENVIADA'", [casoId]);
            }
            return true;
        });
        if (cambio) await this.notificarTareas([casoId]);
        return { ok: true, estado: siguiente };
    }

    async avanzarLote(valor: unknown, datos: Record<string, unknown>, usuario: AuthenticatedUser) {
        const loteId = id(valor);
        const destino = etapasLote.find(paso => paso.siguiente === datos?.estado);
        if (!destino) throw new BadRequestException('Selecciona un avance de lote válido.');
        const comentario = texto(datos.comentario, 2000);
        const cambios = await this.db.transaction(async gestor => {
            const ids: string[] = [];
            const [lote] = await gestor.query<LoteFila[]>('SELECT * FROM proceso_traspaso_lotes WHERE id=? FOR UPDATE', [loteId]);
            if (!lote) throw new NotFoundException('Lote no encontrado.');
            const pendiente = lote.fecha_recibida ? null
                : lote.fecha_enviado_ip || lote.fecha_inscrita_ip ? etapasLote[4]
                : lote.fecha_retornado_bufete ? etapasLote[3]
                : lote.fecha_enviado_notario ? etapasLote[2]
                : lote.fecha_enviado_bufete ? etapasLote[1]
                : etapasLote[0];
            const etapa = destino;
            if (pendiente !== destino) throw new ConflictException('El lote cambió de etapa. Actualízalo antes de continuar.');
            const miembros = await gestor.query<Miembro[]>(`SELECT CAST(b.id AS CHAR) id,CAST(p.id AS CHAR) proceso_traspaso_id,
                b.estado,p.estado estado_caso FROM proceso_traspaso_lote_cuerpos b
                JOIN proceso_traspasos p ON p.id=b.proceso_traspaso_id
                WHERE b.proceso_traspaso_lotes_id=? AND b.estado<>'RECHAZADA' ORDER BY p.id FOR UPDATE`, [loteId]);
            if (!miembros.length) throw new ConflictException('El lote no tiene casos para procesar.');
            const orden: string[] = flujo.map(([estado]) => estado);
            for (const miembro of miembros) {
                const actual = estadoOperativo(miembro.estado_caso, { ...lote, estado_miembro: miembro.estado,
                    fecha_enviado_ip_lote: lote.fecha_enviado_ip });
                if (actual === etapa.anterior) {
                    await this.registrar(gestor, { id: miembro.proceso_traspaso_id, estado: actual }, etapa.siguiente, comentario, usuario);
                    ids.push(miembro.proceso_traspaso_id);
                } else if (orden.indexOf(actual) < orden.indexOf(etapa.siguiente)) {
                    throw new ConflictException('Hay expedientes con un estado incompatible con el avance del lote.');
                }
            }
            if (etapa.siguiente === completado) {
                await gestor.query("UPDATE proceso_traspaso_lote_cuerpos SET estado='OK',updated_at=CURRENT_TIMESTAMP WHERE proceso_traspaso_lotes_id=? AND estado='ENVIADA'", [loteId]);
            }
            await gestor.query(`UPDATE proceso_traspaso_lotes SET ${etapa.fecha}=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, [fechaHonduras().fecha, loteId]);
            return ids;
        });
        await this.notificarTareas(cambios);
        return this.lote(loteId);
    }

    private async notificarTareas(casos: string[]) {
        if (!casos.length) return;
        const { PUSHER_APP_ID: app, PUSHER_APP_KEY: key, PUSHER_APP_SECRET: secret, PUSHER_APP_CLUSTER: cluster = 'mt1' } = process.env;
        if (!app || !key || !secret || !/^\d+$/.test(app) || !/^[a-z0-9]+$/.test(cluster)) return;
        try {
            const filas = await this.db.query<{ id: string; project_id: string | null; asignado: string | null; auditor: string | null; integrante: string | null }[]>(
                `SELECT CAST(t.id AS CHAR) id, CAST(t.project_id AS CHAR) project_id,
                        CAST(t.assigned_to_user_id AS CHAR) asignado, CAST(t.auditor_id AS CHAR) auditor,
                        CAST(u.user_id AS CHAR) integrante
                 FROM t_k_tasks t LEFT JOIN t_k_task_users u ON u.task_id=t.id
                 WHERE t.relacion_tabla='proceso_traspasos' AND t.relacion_id IN (${casos.map(() => '?').join(',')})`, casos);
            const tareas = new Map<string, { proyecto: string | null; canales: Set<string> }>();
            for (const fila of filas) {
                const tarea = tareas.get(fila.id) ?? { proyecto: fila.project_id, canales: new Set<string>() };
                for (const usuario of [fila.asignado, fila.auditor, fila.integrante]) {
                    if (usuario && /^[1-9]\d*$/.test(usuario)) tarea.canales.add('private-private-user.' + usuario);
                }
                tareas.set(fila.id, tarea);
            }
            const eventos = [...tareas].flatMap(([id, tarea]) => {
                const canales = [...tarea.canales];
                return Array.from({ length: Math.ceil(canales.length / 100) }, (_, i) => ({
                    name: 'task.created', channels: canales.slice(i * 100, i * 100 + 100),
                    data: JSON.stringify({ type: 'task_created', task_id: id, project_id: tarea.proyecto }),
                }));
            });
            // Limit concurrent outbound requests when advancing a whole lot.
            const signal = AbortSignal.timeout(3000);
            for (let i = 0; i < eventos.length; i += 8) {
                await Promise.all(eventos.slice(i, i + 8).map(async evento => {
                    const path = `/apps/${app}/events`;
                    const body = JSON.stringify(evento);
                    const parametros = new URLSearchParams({
                        auth_key: key, auth_timestamp: String(Math.floor(Date.now() / 1000)), auth_version: '1.0',
                        body_md5: createHash('md5').update(body).digest('hex'),
                    });
                    const firma = createHmac('sha256', secret).update(`POST\n${path}\n${parametros}`).digest('hex');
                    parametros.set('auth_signature', firma);
                    const respuesta = await fetch(`https://api-${cluster}.pusher.com${path}?${parametros}`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
                    });
                    if (!respuesta.ok) this.logger.warn(`Pusher devolvió HTTP ${respuesta.status} al avisar sobre un traspaso.`);
                }));
            }
        } catch {
            this.logger.warn('No se pudo publicar el aviso de traspaso en Pusher.');
        }
    }

    async direccion(datos: Record<string, unknown>) {
        const casoId = id(datos?.id);
        const colonia = id(datos.colonia_id);
        await this.db.transaction(async gestor => {
            const [caso] = await gestor.query('SELECT id FROM proceso_traspasos WHERE id=? FOR UPDATE', [casoId]);
            if (!caso) throw new NotFoundException('Expediente no encontrado.');
            const [existe] = await gestor.query('SELECT id FROM colonias WHERE id=?', [colonia]);
            if (!existe) throw new BadRequestException('Selecciona una colonia válida.');
            await gestor.query('UPDATE proceso_traspasos SET colonia_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [colonia, casoId]);
        });
        return { ok: true };
    }
}
