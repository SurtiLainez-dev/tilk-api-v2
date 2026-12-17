import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import {
  fechaHonduras,
  ZONA_HORARIA_HONDURAS,
} from '../../common/helpers/fecha.helper.js';
import { MailService } from '../../common/mail/mail.service.js';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { SacGestionPregunta } from '../../database/entities/gestiones-sac.entity.js';

type Respuestas = Record<string, string | number>;

function fecha(valor: unknown): string {
  if (
    typeof valor !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(valor) ||
    !Number.isFinite(Date.parse(valor)) ||
    new Date(valor).toISOString().slice(0, 10) !== valor
  )
    throw new BadRequestException('Fecha inválida.');
  return valor;
}

function id(valor: unknown): string {
  if (
    typeof valor !== 'string' ||
    !/^[1-9]\d{0,19}$/.test(valor) ||
    BigInt(valor) > 18446744073709551615n
  )
    throw new BadRequestException('Identificador inválido.');
  return valor;
}

function json<T>(valor: unknown, defecto: T): T {
  return valor == null
    ? defecto
    : typeof valor === 'string'
      ? (JSON.parse(valor) as T)
      : (valor as T);
}

const datosVenta = `
    FROM sac_gestiones g JOIN factura_ventas f ON f.id=g.factura_id
    JOIN ventas v ON v.id=g.venta_id
    LEFT JOIN clientes c ON c.id=v.cliente_id
    LEFT JOIN sucursals s ON s.id=g.sucursal_id
    LEFT JOIN users u ON u.id=g.agente_id`;

@Injectable()
class RegistroNocturnoSac implements OnApplicationBootstrap, OnModuleDestroy {
  private tarea?: CronJob;
  private reintentoCorreo?: CronJob;
  private readonly logger = new Logger(RegistroNocturnoSac.name);
  constructor(
    private readonly db: DataSource,
    private readonly mail: MailService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.GESTIONES_SAC_NOCTURNO !== 'true') return;
    this.tarea = CronJob.from({
      cronTime: '0 0 0 * * *',
      timeZone: ZONA_HORARIA_HONDURAS,
      onTick: () => this.registrar(),
      start: true,
      waitForCompletion: true,
    });
    this.reintentoCorreo = CronJob.from({
      cronTime: '0 */5 * * * *',
      timeZone: ZONA_HORARIA_HONDURAS,
      onTick: () => this.enviarAvisoPendiente(),
      start: true,
      waitForCompletion: true,
    });
  }

  onModuleDestroy() {
    void this.tarea?.stop();
    void this.reintentoCorreo?.stop();
  }

  private async registrar() {
    const hoy = fechaHonduras().fecha;
    const dia = new Date(Date.parse(hoy) - 86400000).toISOString().slice(0, 10);
    // Solo el día comercial recién cerrado. La carga histórica tiene su propio script.
    this.logger.warn(
      'Registrar ventas SAC · Solo fecha ' +
        dia +
        ' · Se omiten ventas ya registradas.',
    );
    try {
      const registradas = await this.db.transaction(async (manager) => {
        await manager.query(
          'INSERT INTO sac_gestion_cortes (fecha,registradas) VALUES (?,0) ON DUPLICATE KEY UPDATE fecha=fecha',
          [dia],
        );
        const resultado = await manager.query(
          `
                    INSERT INTO sac_gestiones (venta_id,factura_id,fecha_venta,sucursal_id)
                    SELECT f.venta_id,f.factura_id,f.fecha_venta,f.sucursal_id
                    FROM sac_gestion_facturas_fuente f WHERE f.fecha_venta=?
                    AND NOT EXISTS (SELECT 1 FROM sac_gestiones g WHERE g.venta_id=f.venta_id)
                    AND NOT EXISTS (SELECT 1 FROM factura_ventas anterior
                      WHERE anterior.venta_id=f.venta_id AND anterior.fecha=f.fecha_venta AND anterior.id<f.factura_id)
                    ORDER BY f.factura_id ON DUPLICATE KEY UPDATE venta_id=sac_gestiones.venta_id`,
          [dia],
        );
        await manager.query(
          'UPDATE sac_gestion_cortes SET registradas=registradas+?, ejecutado_at=CURRENT_TIMESTAMP WHERE fecha=?',
          [resultado.affectedRows, dia],
        );
        if (resultado.affectedRows > 0) {
          await manager.query(
            'INSERT INTO sac_gestion_correos (fecha,cantidad) VALUES (?,?) ON DUPLICATE KEY UPDATE cantidad=cantidad',
            [dia, resultado.affectedRows],
          );
        }
        return resultado.affectedRows;
      });
      this.logger.log(
        'Ventas SAC registradas para ' + dia + ': ' + registradas,
      );
      if (registradas > 0) await this.enviarAvisoPendiente();
    } catch (error) {
      this.logger.error(
        'Falló el registro de ventas SAC para ' + dia,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async enviarAvisoPendiente() {
    try {
      await this.db.transaction(async (manager) => {
        const [aviso] = await manager.query(
          'SELECT DATE_FORMAT(fecha, "%Y-%m-%d") fecha,cantidad FROM sac_gestion_correos WHERE enviado_at IS NULL ORDER BY fecha LIMIT 1 FOR UPDATE',
        );
        if (!aviso) return;
        await this.mail.enviarCorreo(
          'williams_santos@grupolainez.com',
          'Nuevas gestiones de SAC',
          '<p>Se han agregado ' +
            Number(aviso.cantidad) +
            ' gestiones nuevas a las llamadas de SAC.</p>',
        );
        await manager.query(
          'UPDATE sac_gestion_correos SET enviado_at=CURRENT_TIMESTAMP WHERE fecha=?',
          [aviso.fecha],
        );
      });
    } catch (error) {
      this.logger.error(
        'No se pudo enviar el aviso de SAC. Se reintentará en el siguiente ciclo.',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

@Controller('sac/gestiones')
class GestionesSacController {
  constructor(
    private readonly db: DataSource,
    private readonly permisos: PermisosService,
  ) {}

  private async usuario(req: AuthenticatedRequest) {
    await this.permisos.verificarAccesoModulo(req.user.id, 'sac');
    return String(req.user.id);
  }

  @Get('preguntas')
  @Header('Cache-Control', 'no-store')
  async preguntas(@Req() req: AuthenticatedRequest) {
    await this.usuario(req);
    return this.db
      .getRepository(SacGestionPregunta)
      .find({ order: { orden: 'ASC', id: 'ASC' } });
  }

  @Post('preguntas')
  @Header('Cache-Control', 'no-store')
  async crear(
    @Req() req: AuthenticatedRequest,
    @Body() body: Partial<SacGestionPregunta>,
  ) {
    await this.usuario(req);
    const repo = this.db.getRepository(SacGestionPregunta);
    return repo.save(repo.create(this.validarPregunta(body)));
  }

  @Put('preguntas/:id')
  @Header('Cache-Control', 'no-store')
  async editar(
    @Req() req: AuthenticatedRequest,
    @Param('id') clave: string,
    @Body() body: Partial<SacGestionPregunta>,
  ) {
    await this.usuario(req);
    const repo = this.db.getRepository(SacGestionPregunta);
    const pregunta = await repo.findOneBy({ id: Number(id(clave)) });
    if (!pregunta) throw new NotFoundException('Pregunta no encontrada.');
    return repo.save(Object.assign(pregunta, this.validarPregunta(body)));
  }

  private validarPregunta(body: Partial<SacGestionPregunta>) {
    const texto = typeof body?.texto === 'string' ? body.texto.trim() : '';
    if (
      !texto ||
      texto.length > 400 ||
      !['estrellas', 'opcion', 'texto'].includes(body?.tipo ?? '') ||
      !Number.isInteger(body.orden) ||
      body.orden! < 0 ||
      body.orden! > 100000 ||
      typeof body.activa !== 'boolean' ||
      typeof body.requerida !== 'boolean'
    )
      throw new BadRequestException('Revisa el texto, tipo y orden.');
    const opciones = body.tipo === 'texto' ? [] : (body.opciones ?? []);
    if (
      !Array.isArray(opciones) ||
      opciones.length > 12 ||
      opciones.some(
        (opcion) =>
          typeof opcion !== 'string' ||
          !opcion.trim() ||
          opcion.trim().length > 80,
      )
    )
      throw new BadRequestException('Revisa las opciones de respuesta.');
    const limpias = [...new Set(opciones.map((opcion) => opcion.trim()))];
    if (body.tipo === 'opcion' && limpias.length < 2)
      throw new BadRequestException('Agrega al menos dos opciones.');
    return {
      texto,
      tipo: body.tipo!,
      opciones: limpias.length ? limpias : null,
      orden: body.orden!,
      requerida: body.requerida,
      activa: body.activa,
    };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async listar(
    @Req() req: AuthenticatedRequest,
    @Query('vista') vista = 'pendientes',
    @Query('q') q = '',
    @Query('pagina') pagina = '1',
  ) {
    await this.usuario(req);
    if (typeof q !== 'string' || !/^[1-9]\d{0,5}$/.test(pagina))
      throw new BadRequestException('Filtro inválido.');
    const filtro = '%' + q.trim().slice(0, 90).replace(/[!%_]/g, '!$&') + '%';
    const pendientes = vista !== 'realizadas';
    const filas = await this.db.query(
      `
            SELECT CAST(g.venta_id AS CHAR) venta_id, f.contador factura, v.cod cuenta,
                DATE_FORMAT(g.fecha_venta,'%Y-%m-%d') fecha, s.nombre sucursal, v.tipo_venta,
                CONCAT_WS(' ',c.nombres,c.apellidos) cliente, g.estado, u.usuario agente,
                (SELECT CONCAT_WS(' ',t.cod_pais,t.tel) FROM telefonos_clientes t
                   WHERE t.cliente_id=v.cliente_id AND TRIM(t.tel)<>''
                   ORDER BY t.is_principal DESC,t.id LIMIT 1) telefono
            ${datosVenta}
            WHERE g.estado ${pendientes ? "<>'realizada'" : "='realizada'"}
            AND (CONCAT_WS(' ',c.nombres,c.apellidos) LIKE ? ESCAPE '!' OR f.contador LIKE ? ESCAPE '!' OR v.cod LIKE ? ESCAPE '!')
            ORDER BY ${pendientes ? 'g.fecha_venta ASC,g.venta_id ASC' : 'g.finalizada_at DESC,g.venta_id DESC'}
            LIMIT 26 OFFSET ?`,
      [filtro, filtro, filtro, (Number(pagina) - 1) * 25],
    );
    return { filas: filas.slice(0, 25), siguiente: filas.length > 25 };
  }

  @Get('informes')
  @Header('Cache-Control', 'no-store')
  async informes(
    @Req() req: AuthenticatedRequest,
    @Query('desde') desde: string,
    @Query('hasta') hasta: string,
    @Query('sucursal') sucursal = '',
    @Query('tipo') tipo = '',
  ) {
    await this.usuario(req);
    const inicio = fecha(desde),
      fin = fecha(hasta);
    if (inicio > fin || Date.parse(fin) - Date.parse(inicio) > 366 * 86400000)
      throw new BadRequestException('Selecciona un rango de hasta un año.');
    if (tipo && !['1', '2'].includes(tipo))
      throw new BadRequestException('Tipo de compra inválido.');
    const filtro =
      'g.fecha_venta BETWEEN ? AND ?' +
      (sucursal ? ' AND g.sucursal_id=?' : '') +
      (tipo ? ' AND v.tipo_venta=?' : '');
    const params = [
      inicio,
      fin,
      ...(sucursal ? [id(sucursal)] : []),
      ...(tipo ? [tipo] : []),
    ];
    const [[totales], cortes, sucursales, calificaciones] = await Promise.all([
      this.db.query(
        `SELECT COUNT(*) ventas, COALESCE(SUM(g.estado='realizada'),0) realizadas,
                COALESCE(SUM(g.estado='realizada' AND JSON_UNQUOTE(JSON_EXTRACT(g.respuestas,'$."9"'))='Sí'),0) recomienda,
                COALESCE(SUM(g.estado='realizada' AND JSON_UNQUOTE(JSON_EXTRACT(g.respuestas,'$."9"')) IN ('Sí','No')),0) recomendaciones,
                COALESCE(SUM(EXISTS(SELECT 1 FROM sac_gestion_intentos i WHERE i.venta_id=g.venta_id AND i.resultado IN ('no_contesto','completada'))),0) llamadas
                FROM sac_gestiones g JOIN ventas v ON v.id=g.venta_id WHERE ${filtro}`,
        params,
      ),
      this.db.query(
        `SELECT DATE_FORMAT(fecha,'%Y-%m-%d') fecha,registradas FROM sac_gestion_cortes WHERE fecha BETWEEN ? AND ? ORDER BY fecha DESC`,
        [inicio, fin],
      ),
      this.db.query(
        'SELECT CAST(id AS CHAR) id,nombre FROM sucursals ORDER BY nombre',
      ),
      this.db.query(
        `SELECT p.texto, COUNT(*) respuestas,
                ROUND(AVG(CAST(JSON_UNQUOTE(JSON_EXTRACT(g.respuestas, CONCAT('$."',p.id,'"'))) AS UNSIGNED)),2) promedio
                FROM sac_gestiones g JOIN ventas v ON v.id=g.venta_id
                JOIN JSON_TABLE(g.cuestionario,'$[*]' COLUMNS (
                    id INT PATH '$.id', texto VARCHAR(400) PATH '$.texto', tipo VARCHAR(12) PATH '$.tipo'
                )) p ON p.tipo='estrellas'
                WHERE ${filtro} AND g.estado='realizada'
                  AND JSON_TYPE(JSON_EXTRACT(g.respuestas, CONCAT('$."',p.id,'"'))) IN ('INTEGER','DOUBLE')
                GROUP BY p.id,p.texto ORDER BY p.id,p.texto`,
        params,
      ),
    ]);
    return { ...totales, cortes, sucursales, calificaciones };
  }

  @Get(':venta')
  @Header('Cache-Control', 'no-store')
  async detalle(
    @Req() req: AuthenticatedRequest,
    @Param('venta') venta: string,
  ) {
    await this.usuario(req);
    const clave = id(venta);
    const [[gestion], articulos, intentos] = await Promise.all([
      this.db.query(
        `SELECT CAST(g.venta_id AS CHAR) venta_id, f.contador factura, v.cod cuenta,
                DATE_FORMAT(g.fecha_venta,'%Y-%m-%d') fecha, s.nombre sucursal, v.tipo_venta,
                CONCAT_WS(' ',c.nombres,c.apellidos) cliente, g.estado, u.usuario agente,
                g.cuestionario,g.respuestas,DATE_FORMAT(g.finalizada_at,'%Y-%m-%d %H:%i') finalizada,
                (SELECT CONCAT_WS(' ',t.cod_pais,t.tel) FROM telefonos_clientes t WHERE t.cliente_id=v.cliente_id AND TRIM(t.tel)<>''
                    ORDER BY t.is_principal DESC,t.id LIMIT 1) telefono ${datosVenta} WHERE g.venta_id=?`,
        [clave],
      ),
      this.db.query(
        `SELECT COALESCE(a.nombre_articulo,CONCAT('Artículo ',fc.articulo_id)) nombre,fc.cantidad
                FROM facturas_contados fc LEFT JOIN articulos a ON a.id=fc.articulo_id WHERE fc.venta_id=? ORDER BY fc.id`,
        [clave],
      ),
      this.db.query(
        `SELECT i.resultado,DATE_FORMAT(i.creado_at,'%Y-%m-%d %H:%i') fecha,u.usuario agente
                FROM sac_gestion_intentos i LEFT JOIN users u ON u.id=i.agente_id WHERE i.venta_id=? ORDER BY i.id DESC LIMIT 30`,
        [clave],
      ),
    ]);
    if (!gestion) throw new NotFoundException('Gestión no encontrada.');
    return {
      ...gestion,
      cuestionario: json(gestion.cuestionario, []),
      respuestas: json(gestion.respuestas, {}),
      articulos,
      intentos,
    };
  }

  @Post(':venta/accion')
  @Header('Cache-Control', 'no-store')
  async accion(
    @Req() req: AuthenticatedRequest,
    @Param('venta') venta: string,
    @Body() body: { accion?: string; respuestas?: Respuestas },
  ) {
    const usuario = await this.usuario(req);
    const clave = id(venta);
    const accion = body?.accion;
    if (
      !['iniciar', 'guardar', 'enviar', 'no_contesto', 'sin_telefono'].includes(
        accion ?? '',
      )
    )
      throw new BadRequestException('Acción inválida.');
    await this.db.transaction(async (manager) => {
      const [gestion] = await manager.query(
        `SELECT estado,CAST(agente_id AS CHAR) agente_id,
                reserva_hasta>CURRENT_TIMESTAMP reservada,cuestionario,respuestas FROM sac_gestiones WHERE venta_id=? FOR UPDATE`,
        [clave],
      );
      if (!gestion) throw new NotFoundException('Gestión no encontrada.');
      if (gestion.estado === 'realizada') {
        if (accion === 'enviar' && gestion.agente_id === usuario) return;
        throw new ConflictException('Esta gestión ya está realizada.');
      }
      if (Number(gestion.reservada) && gestion.agente_id !== usuario)
        throw new ConflictException(
          'Otro agente está atendiendo esta gestión.',
        );
      if (accion !== 'iniciar' && gestion.agente_id !== usuario)
        throw new ConflictException(
          'Abre nuevamente la gestión para continuar.',
        );
      if (accion === 'no_contesto' || accion === 'sin_telefono') {
        await manager.query(
          "UPDATE sac_gestiones SET estado='pendiente',reserva_hasta=NULL,agente_id=NULL WHERE venta_id=?",
          [clave],
        );
        await manager.query(
          'INSERT INTO sac_gestion_intentos (venta_id,agente_id,resultado) VALUES (?,?,?)',
          [clave, usuario, accion],
        );
        return;
      }
      const preguntas = gestion.cuestionario
        ? json<SacGestionPregunta[]>(gestion.cuestionario, [])
        : await manager.getRepository(SacGestionPregunta).find({
            where: { activa: true },
            order: { orden: 'ASC', id: 'ASC' },
          });
      if (!preguntas.length)
        throw new ConflictException(
          'Activa al menos una pregunta para iniciar.',
        );
      const respuestas =
        accion === 'iniciar'
          ? json<Respuestas>(gestion.respuestas, {})
          : this.validarRespuestas(
              preguntas,
              body.respuestas,
              accion === 'enviar',
            );
      await manager.query(
        `UPDATE sac_gestiones SET estado=?,agente_id=?,cuestionario=?,respuestas=?,
                reserva_hasta=${accion === 'enviar' ? 'NULL' : 'DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 20 MINUTE)'},
                finalizada_at=${accion === 'enviar' ? 'CURRENT_TIMESTAMP' : 'NULL'} WHERE venta_id=?`,
        [
          accion === 'enviar' ? 'realizada' : 'en_curso',
          usuario,
          JSON.stringify(preguntas),
          JSON.stringify(respuestas),
          clave,
        ],
      );
      if (accion === 'enviar')
        await manager.query(
          "INSERT INTO sac_gestion_intentos (venta_id,agente_id,resultado) VALUES (?,?,'completada')",
          [clave, usuario],
        );
    });
    return this.detalle(req, clave);
  }

  private validarRespuestas(
    preguntas: SacGestionPregunta[],
    valores: Respuestas | undefined,
    finalizar: boolean,
  ) {
    if (!valores || typeof valores !== 'object' || Array.isArray(valores))
      throw new BadRequestException('Respuestas inválidas.');
    const salida: Respuestas = {};
    for (const pregunta of preguntas) {
      const valor = valores[pregunta.id];
      if (valor === undefined || valor === '') {
        if (finalizar && pregunta.requerida)
          throw new BadRequestException('Falta responder: ' + pregunta.texto);
        continue;
      }
      const opcion =
        typeof valor === 'string' && pregunta.opciones?.includes(valor);
      const valida =
        pregunta.tipo === 'estrellas'
          ? opcion ||
            (typeof valor === 'number' &&
              Number.isInteger(valor) &&
              valor >= 1 &&
              valor <= 5)
          : pregunta.tipo === 'opcion'
            ? opcion
            : typeof valor === 'string' &&
              !!valor.trim() &&
              valor.length <= 4000;
      if (!valida)
        throw new BadRequestException(
          'Respuesta inválida para: ' + pregunta.texto,
        );
      salida[pregunta.id] = typeof valor === 'string' ? valor.trim() : valor;
    }
    return salida;
  }
}

@Module({
  imports: [PermisosModule],
  controllers: [GestionesSacController],
  providers: [RegistroNocturnoSac],
})
export class GestionesSacModule {}
