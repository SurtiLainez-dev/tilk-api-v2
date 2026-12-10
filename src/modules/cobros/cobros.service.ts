import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { aperturaCiclo, cuentasCiclo } from './cobros-ciclo-datos.js';
import { ChatwootService } from '../whatsapp/services/chatwoot.service.js';

const canales = ['WHATSAPP', 'LLAMADA', 'VISITA', 'PISO', 'SMS', 'FACEBOOK', 'INSTAGRAM'];
// La posición se guarda en las plantillas numeradas. Agregar variables solo al final.
const variablesNumeradas = ['cliente', 'cuenta', 'cuota', 'fecha_pago', 'saldo', 'mora', 'dias_mora', 'proxima_gestion'];
const fuentesVariables: Record<string, string> = {
    cliente: 'Nombre del titular en la ficha del cliente',
    cuenta: 'Número de cuenta de la venta',
    cuota: 'Importe pendiente de la primera cuota sin liquidar, en lempiras',
    fecha_pago: 'Fecha de vencimiento de esa cuota',
    saldo: 'Saldo actual de la venta',
    mora: 'Importe de mora registrado en la venta',
    dias_mora: 'Días de mora registrados en la venta',
    proxima_gestion: 'Fecha del siguiente contacto programado',
    saldo_vencido: 'Suma de saldos pendientes de obligaciones vencidas, en lempiras',
    asesor: 'Nombres y apellidos del colaborador que abrió la cuenta para gestionarla',
};
const responsablesActivos = `
    FROM users u
    JOIN colaboradors c ON c.id = u.colaborador_id AND c.estado = 1
    WHERE u.estado = 1
`;
const datosCuenta = `
    SELECT CAST(v.id AS CHAR) AS id, v.cod, CAST(v.cliente_id AS CHAR) AS cliente_id,
           CAST(v.cob_portafolio_id AS CHAR) AS portafolio_id, CAST(v.cob_segmento_id AS CHAR) AS segmento_id,
           v.estado, v.saldo_actual, v.mora, v.pagando, v.total_abonado, v.dias_mora,
           DATE_FORMAT(v.proxima_gestion, '%Y-%m-%d') AS proxima_gestion,
           CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente, s.nombre AS segmento,
           s.mensaje_whatsapp, s.guion_llamada
    FROM ventas v JOIN clientes c ON c.id = v.cliente_id
    LEFT JOIN cob_segmentos s ON s.id = v.cob_segmento_id
`;
const filtroHoy = 'v.estado IN (1, 2) AND v.saldo_actual > 0 AND v.proxima_gestion <= ?';

@Injectable()
export class CobrosService {
    constructor(private readonly db: DataSource, private readonly chatwoot: ChatwootService) {}

    private id(valor: unknown) {
        if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor)) throw new BadRequestException('Identificador inválido.');
        return valor;
    }

    private texto(valor: unknown, limite: number, requerido = false) {
        if (typeof valor !== 'string' || valor.trim().length > limite || (requerido && !valor.trim())) {
            throw new BadRequestException('Revisa los campos de texto.');
        }
        return valor.trim();
    }

    private uuid(valor: unknown) {
        if (typeof valor !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(valor)) {
            throw new BadRequestException('Identificador de operación inválido.');
        }
        return valor.toLowerCase();
    }

    private async acceso(usuario: number, admin = false, manager = this.db.manager) {
        const [fila] = await manager.query(`
            SELECT u.estado, EXISTS (
                SELECT 1 FROM inicio_modulo_users permiso
                JOIN inicio_modulos modulo ON modulo.id = permiso.inicio_modulo_id
                WHERE permiso.user_id = u.id AND permiso.active = 1
                  AND modulo.\`key\` = ? AND modulo.disable = 0
            ) AS acceso_cobros
            FROM users u WHERE u.id = ?
        `, [admin ? 'coleccion_admin' : 'coleccion', usuario]);
        if (Number(fila?.estado) !== 1 || Number(fila?.acceso_cobros) !== 1) {
            throw new ForbiddenException(admin ? 'No tienes acceso a Colección Admin.' : 'No tienes acceso a Colección.');
        }
    }

    private async portafolio(usuario: number, id: string, admin: boolean, manager = this.db.manager, bloquear = false) {
        await this.acceso(usuario, admin, manager);
        const [fila] = await manager.query(`
            SELECT CAST(id AS CHAR) AS id, nombre, codigo, CAST(user_id AS CHAR) AS user_id,
                   CAST(sucursal_id AS CHAR) AS sucursal_id
            FROM cob_portafolios WHERE id = ? AND (? OR user_id = ?) ${bloquear ? 'FOR UPDATE' : ''}
        `, [this.id(id), admin, usuario]);
        if (!fila) throw new NotFoundException('No tienes un portafolio accesible con ese identificador.');
        return fila;
    }

    async catalogo(usuario: number, admin = false) {
        await this.acceso(usuario, admin);
        const hoy = fechaHonduras().fecha;
        const [segmentos, portafolios, usuarios, sucursales] = await Promise.all([
            admin ? this.db.query(`SELECT CAST(id AS CHAR) AS id, nombre, alias, inicio, final, color, explicacion,
                                  mensaje_whatsapp, guion_llamada FROM cob_segmentos ORDER BY inicio, id`) : [],
            this.db.query(`SELECT CAST(p.id AS CHAR) AS id, p.nombre, p.codigo, CAST(p.user_id AS CHAR) AS user_id,
                                  CAST(p.sucursal_id AS CHAR) AS sucursal_id,
                                  NULLIF(TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)), '') AS responsable, s.nombre AS sucursal,
                                  (SELECT COUNT(*) FROM ventas v WHERE v.cob_portafolio_id=p.id AND ${filtroHoy}) AS pendientes,
                                  (SELECT COUNT(*) FROM cob_gestions g WHERE g.cob_portafolio_id=p.id) AS total_gestiones
                           FROM cob_portafolios p LEFT JOIN users u ON u.id=p.user_id
                           LEFT JOIN colaboradors c ON c.id=u.colaborador_id
                           LEFT JOIN sucursals s ON s.id=p.sucursal_id
                           WHERE ? OR p.user_id=? ORDER BY p.nombre, p.id`, [hoy, admin, usuario]),
            admin ? this.db.query(`
                SELECT CAST(u.id AS CHAR) AS id,
                       TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)) AS nombre, u.usuario
                ${responsablesActivos}
                ORDER BY c.nombres, c.apellidos, u.usuario, u.id
            `) : [],
            admin ? this.db.query('SELECT CAST(id AS CHAR) AS id, nombre FROM sucursals ORDER BY nombre') : [],
        ]);
        if (admin) return { admin, segmentos, portafolios, usuarios, sucursales, fuentesVariables };
        const [[perfil], [actividad]] = await Promise.all([
            this.db.query(`
                SELECT u.usuario, NULLIF(TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)), '') AS colaborador,
                       c.codigo AS codigo_colaborador, s.nombre AS sucursal
                FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id
                LEFT JOIN sucursals s ON s.id=c.sucursal_id WHERE u.id=?
            `, [usuario]),
            this.db.query(`
                SELECT COUNT(*) AS gestiones,
                       COALESCE(SUM(JSON_UNQUOTE(JSON_EXTRACT(gestiones,'$.promesa'))='true'),0) AS promesas
                FROM cob_gestions WHERE fecha_gestion=? AND operacion_uuid IS NOT NULL
                  AND JSON_UNQUOTE(JSON_EXTRACT(gestiones,'$.usuario_id'))=?
            `, [hoy, String(usuario)]),
        ]);
        return { admin, segmentos, portafolios, usuarios, sucursales, perfil, actividad, hoy };
    }

    async guardarSegmento(usuario: number, id: string, body: Record<string, unknown>) {
        await this.acceso(usuario, true);
        const nombre = this.texto(body.nombre, 50, true);
        const alias = this.texto(body.alias, 25, true);
        const color = this.texto(body.color, 10);
        const explicacion = this.texto(body.explicacion, 3000);
        const mensaje = this.texto(body.mensaje_whatsapp ?? '', 1024);
        const guion = this.texto(body.guion_llamada ?? '', 4000);
        for (const [nombrePlantilla, plantilla] of [['WhatsApp', mensaje], ['Guion de llamada', guion]]) {
            const limpia = plantilla.replace(/\{\{([^{}]+)\}\}/g, (_token, variable: string) => {
                const clave = variable.trim();
                if (!Object.hasOwn(fuentesVariables, clave)) {
                    throw new BadRequestException(`En ${nombrePlantilla}, reemplaza {{${clave}}} por una variable de la lista.`);
                }
                return '';
            });
            if (/\{\{|\}\}/.test(limpia)) throw new BadRequestException('Revisa el formato de las variables.');
        }
        await this.db.transaction(async manager => {
            const segmentos = await manager.query<Array<{ id: string; inicio: number; final: number }>>(
                'SELECT CAST(id AS CHAR) AS id, inicio, final FROM cob_segmentos ORDER BY inicio, id FOR UPDATE',
            );
            const segmentoId = this.id(id);
            const segmento = segmentos.find(fila => fila.id === segmentoId);
            if (!segmento) throw new NotFoundException('Segmento no encontrado.');
            const inicio = body.inicio;
            const final = body.final;
            if (typeof inicio !== 'number' || typeof final !== 'number' || !Number.isInteger(inicio) ||
                !Number.isInteger(final) || final > 2147483647 ||
                (segmento.inicio === -1 ? inicio !== -1 || final !== -1 : inicio < 0 || final < inicio)) {
                throw new BadRequestException('Rango de mora inválido.');
            }
            if (inicio !== segmento.inicio || final !== segmento.final) {
                const rangos = segmentos.filter(fila => fila.inicio >= 0)
                    .map(fila => fila.id === id ? { inicio, final } : fila)
                    .sort((a, b) => a.inicio - b.inicio);
                if (rangos.some((fila, indice) => fila.inicio !== (indice ? rangos[indice - 1].final + 1 : 0)) ||
                    final < segmento.final && rangos[rangos.length - 1].final < segmento.final) {
                    throw new BadRequestException('Los segmentos deben cubrir los días de mora sin dejar huecos ni superponerse.');
                }
            }
            await manager.query(`
                UPDATE cob_segmentos SET nombre=?, alias=?, inicio=?, final=?, color=?, explicacion=?,
                    mensaje_whatsapp=?, guion_llamada=?, updated_at=CURRENT_TIMESTAMP WHERE id=?
            `, [nombre, alias, inicio, final, color, explicacion, mensaje || null, guion || null, id]);
        });
        return { ok: true };
    }

    async guardarPortafolio(usuario: number, id: string | null, body: Record<string, unknown>) {
        await this.acceso(usuario, true);
        const responsable = this.id(body.user_id);
        return this.db.transaction(async manager => {
            const [activo] = await manager.query(`
                SELECT u.id ${responsablesActivos} AND u.id = ? FOR UPDATE
            `, [responsable]);
            if (!activo) throw new BadRequestException('Selecciona un usuario activo vinculado a un colaborador activo.');
            if (id) {
                const portfolio = await this.portafolio(usuario, id, true, manager, true);
                const nombre = this.texto(body.nombre ?? portfolio.nombre, 50, true);
                const codigo = this.texto(body.codigo ?? portfolio.codigo, 10, true);
                const [duplicado] = await manager.query('SELECT id FROM cob_portafolios WHERE sucursal_id=? AND codigo=? AND id<>?',
                    [portfolio.sucursal_id, codigo, id]);
                if (duplicado) throw new ConflictException('El código ya existe para esta sucursal.');
                await manager.query('UPDATE cob_portafolios SET user_id=?, nombre=?, codigo=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
                    [responsable, nombre, codigo, id]);
                return { id };
            }
            const sucursal = this.id(body.sucursal_id);
            const [existe] = await manager.query('SELECT id FROM sucursals WHERE id=? FOR UPDATE', [sucursal]);
            if (!existe) throw new BadRequestException('Selecciona una sucursal válida.');
            const nombre = this.texto(body.nombre, 50, true);
            const codigo = this.texto(body.codigo, 10, true);
            const [duplicado] = await manager.query('SELECT id FROM cob_portafolios WHERE sucursal_id=? AND codigo=?', [sucursal, codigo]);
            if (duplicado) throw new ConflictException('El código ya existe para esta sucursal.');
            const resultado = await manager.query(`
                INSERT INTO cob_portafolios
                    (sucursal_id,user_id,nombre,codigo,total_ingresos,valor_cuotas,cant_cuentas,normalidad,
                     saldo_cumplimiento,gerencial,total_corriente,saldo_proyeccion,proyeccion_normalidad,
                     valor_cuotas_proyeccion,created_at,updated_at)
                VALUES (?,?,?,?,0,0,0,0,0,0,0,0,0,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            `, [sucursal, responsable, nombre, codigo]);
            return { id: String(resultado.insertId) };
        });
    }

    async tablero(usuario: number, id: string, admin = false) {
        const portafolio = await this.portafolio(usuario, id, admin);
        const hoy = fechaHonduras().fecha;
        const [segmentos, conteos, [pendientes], ciclo] = await Promise.all([
            this.db.query<Array<{ id: string; nombre: string; color: string }>>(
                'SELECT CAST(id AS CHAR) AS id, nombre, color FROM cob_segmentos ORDER BY inicio, id',
            ),
            this.db.query<Array<{ id: string | null; cantidad: number | string }>>(`SELECT CAST(v.cob_segmento_id AS CHAR) AS id, COUNT(*) AS cantidad
                           FROM ventas v WHERE v.cob_portafolio_id=? GROUP BY v.cob_segmento_id`, [id]),
            this.db.query(`SELECT COUNT(*) AS cantidad FROM ventas v WHERE v.cob_portafolio_id=? AND ${filtroHoy}`, [id, hoy]),
            this.cicloActivo(this.db.manager, id, hoy),
        ]);
        const cantidades = new Map(conteos.map(fila => [fila.id, Number(fila.cantidad)]));
        const ids = new Set(segmentos.map(fila => fila.id));
        const sinSegmento = conteos.filter(fila => !fila.id || !ids.has(fila.id)).reduce((suma, fila) => suma + Number(fila.cantidad), 0);
        return { portafolio, hoy, ciclo_activo: Boolean(ciclo), columnas: [
            { id: 'hoy', nombre: 'Gestiones de hoy', cantidad: Number(pendientes.cantidad) },
            ...segmentos.map(fila => ({ ...fila, cantidad: cantidades.get(fila.id) ?? 0 })),
            { id: 'sin-segmento', nombre: 'Sin segmento', cantidad: sinSegmento },
        ] };
    }

    private async cicloActivo(manager: EntityManager, id: string, hoy: string, bloquear = false) {
        const [ciclo] = await manager.query(`
            SELECT CAST(id AS CHAR) AS id, DATE_FORMAT(fecha_inicio,'%Y-%m-%d') AS inicio,
                   DATE_FORMAT(fecha_fin,'%Y-%m-%d') AS fin
            FROM cob_ciclos WHERE portafolio_activo=? AND ? BETWEEN fecha_inicio AND fecha_fin
            ${bloquear ? 'FOR UPDATE' : ''}
        `, [id, hoy]);
        return ciclo;
    }

    async diagnostico(usuario: number, id: string, admin: boolean) {
        await this.portafolio(usuario, id, admin);
        const [cuentas, segmentos] = await Promise.all([
            cuentasCiclo(this.db.manager, id, fechaHonduras().fecha),
            this.db.query<Array<{ id: string; nombre: string; inicio: number; final: number }>>(
                'SELECT CAST(id AS CHAR) AS id,nombre,inicio,final FROM cob_segmentos ORDER BY inicio,id'),
        ]);
        const centavos = (valor: unknown) => Math.round(Number(valor) * 100);
        return cuentas.flatMap(cuenta => {
            const dias = Number(cuenta.estado) === 3 ? -1 : Number(cuenta.dias_mora);
            const segmento = segmentos.find(s => dias >= s.inicio && dias <= s.final);
            const errores: string[] = [];
            if (Number(cuenta.diferencias)) errores.push('Obligaciones con saldos inconsistentes');
            if (centavos(cuenta.saldo_actual) !== centavos(cuenta.saldo_detalle)) errores.push('Saldo de venta distinto al detalle');
            if (centavos(cuenta.saldo_actual_cap) !== centavos(cuenta.capital_detalle)) errores.push('Capital de venta distinto al detalle');
            if (dias >= 0 && dias !== Number(cuenta.dias_registrados)) errores.push('Días de mora desactualizados');
            if (!segmento || cuenta.segmento_id !== segmento.id) errores.push('Segmento incorrecto');
            return errores.length ? [{ ...cuenta, esperado: segmento?.nombre ?? 'Sin rango configurado', errores }] : [];
        });
    }

    private fechaFin(fin: unknown, hoy: string) {
        const fecha = this.texto(fin, 10, true);
        const dia = new Date(fecha + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(+dia)
            || dia.toISOString().slice(0, 10) !== fecha || fecha < hoy) {
            throw new BadRequestException('Selecciona una fecha de cierre válida.');
        }
        return fecha;
    }

    private async resumenApertura(manager: EntityManager, id: string, hoy: string, fin: string) {
        const apertura = await aperturaCiclo(manager, id, hoy, fin);
        const [anterior] = await manager.query(`
            SELECT cierre FROM cob_ciclos WHERE portafolio_id=? AND cerrado_at IS NOT NULL
            ORDER BY cerrado_at DESC,id DESC LIMIT 1
        `, [id]);
        const cierre = typeof anterior?.cierre === 'string' ? JSON.parse(anterior.cierre) : anterior?.cierre;
        const nombres = new Map(apertura.cuentas.map(c => [c.segmento_id ?? 'sin-segmento', c.segmento ?? 'Sin segmento']));
        const segmentos = new Map<string, number>();
        for (const cuota of apertura.cuotas) {
            const grupo = cuota.segmento_id ?? 'sin-segmento';
            segmentos.set(grupo, (segmentos.get(grupo) ?? 0) + Math.round(Number(cuota.capital) * 100));
        }
        const sugerencias = Array.from(segmentos, ([id, capital]) => {
            const previo = cierre?.segmentos?.find((s: { id: string }) => s.id === id);
            const tasa = Number(previo?.base) > 0 ? Math.min(1, Number(previo.cobrado) / Number(previo.base)) : null;
            return { id, nombre: nombres.get(id), capital: capital / 100,
                sugerida: tasa === null ? null : Math.round(capital * tasa) / 100 };
        });
        const revision = createHash('sha256').update(JSON.stringify({ hoy, fin, apertura, sugerencias })).digest('hex');
        return { ...apertura, sugerencias, revision };
    }

    async previsualizarCiclo(usuario: number, id: string, fin: unknown) {
        await this.portafolio(usuario, id, true);
        const hoy = fechaHonduras().fecha;
        return this.db.transaction('REPEATABLE READ', manager => this.resumenApertura(manager, id, hoy, this.fechaFin(fin, hoy)));
    }

    async abrirCiclo(usuario: number, id: string, body: Record<string, unknown>) {
        const hoy = fechaHonduras().fecha;
        const fin = this.fechaFin(body.fin, hoy);
        const comentarios = this.texto(body.comentarios ?? '', 4000);
        if (!body.metas || typeof body.metas !== 'object' || Array.isArray(body.metas)) {
            throw new BadRequestException('Ingresa las metas por segmento.');
        }
        const propuestas = body.metas as Record<string, unknown>;
        return this.db.transaction('REPEATABLE READ', async manager => {
            await this.portafolio(usuario, id, true, manager, true);
            const [abierto] = await manager.query('SELECT id FROM cob_ciclos WHERE portafolio_activo=? FOR UPDATE', [id]);
            if (abierto) throw new ConflictException('Cierra el ciclo anterior antes de abrir otro.');
            const apertura = await this.resumenApertura(manager, id, hoy, fin);
            if (body.revision !== apertura.revision) {
                throw new ConflictException('La cartera cambió desde la vista previa. Revisa y confirma nuevamente la base inicial.');
            }
            if (!apertura.cuotas.length) throw new BadRequestException('No hay cuotas elegibles para el ciclo.');
            const metas = apertura.sugerencias.map(segmento => {
                const meta = propuestas[segmento.id];
                if (typeof meta !== 'number' || !Number.isFinite(meta) || meta < 0 || meta > segmento.capital
                    || Math.abs(meta * 100 - Math.round(meta * 100)) > 0.000001) {
                    throw new BadRequestException(`Revisa la meta de ${segmento.nombre} y actualiza la vista previa.`);
                }
                return { ...segmento, meta };
            });
            await manager.query(`
                INSERT INTO cob_ciclos (portafolio_id,supervisor_id,fecha_inicio,fecha_fin,comentarios,metas,apertura)
                VALUES (?,?,?,?,?,?,?)
            `, [id, usuario, hoy, fin, comentarios, JSON.stringify(metas), JSON.stringify(apertura)]);
            return { ok: true };
        });
    }

    private async avanceCiclo(manager: EntityManager, ciclo: { id: string; apertura: any; metas: any }) {
        const apertura = typeof ciclo.apertura === 'string' ? JSON.parse(ciclo.apertura) : ciclo.apertura;
        const metas = typeof ciclo.metas === 'string' ? JSON.parse(ciclo.metas) : ciclo.metas;
        const abonos = await manager.query<Array<{ pago_id: string; capital: string; total: string }>>(`
            SELECT CAST(a.pago_id AS CHAR) AS pago_id,SUM(a.capital) AS capital,SUM(a.total) AS total
            FROM cob_ciclo_abonos a JOIN recibos r ON r.id=a.recibo_id
            WHERE a.ciclo_id=? GROUP BY a.pago_id
        `, [ciclo.id]);
        const porCuota = new Map(abonos.map(abono => [abono.pago_id, abono]));
        const grupos = new Map<string, number>();
        const cuotas = (apertura.cuotas as Awaited<ReturnType<typeof aperturaCiclo>>['cuotas']).map(cuota => {
            const abono = porCuota.get(cuota.id);
            porCuota.delete(cuota.id);
            const falta = Math.max(0, Math.round(Number(cuota.saldo) * 100) - Math.round(Number(abono?.total ?? 0) * 100));
            const grupo = cuota.segmento_id ?? 'sin-segmento';
            const capital = Math.min(Number(cuota.capital), Number(abono?.capital ?? 0));
            grupos.set(grupo, (grupos.get(grupo) ?? 0) + Math.round(capital * 100));
            return { ...cuota, abonado: Number(abono?.total ?? 0), falta: falta / 100 };
        });
        return { cuotas, capital_fuera_base: [...porCuota.values()].reduce((total, a) => total + Math.round(Number(a.capital) * 100), 0) / 100,
            segmentos: (metas as Array<{ id: string; nombre: string; capital: number; meta: number }>).map(s => ({
                id: s.id, nombre: s.nombre, base: s.capital, meta: s.meta, cobrado: (grupos.get(s.id) ?? 0) / 100,
            })) };
    }

    async ciclos(usuario: number, id: string, admin: boolean) {
        const portafolio = await this.portafolio(usuario, id, admin);
        const [abierto] = await this.db.query(`
            SELECT CAST(id AS CHAR) AS id, DATE_FORMAT(fecha_inicio,'%Y-%m-%d') AS inicio,
                   DATE_FORMAT(fecha_fin,'%Y-%m-%d') AS fin, comentarios, apertura, metas
            FROM cob_ciclos WHERE portafolio_activo=?
        `, [id]);
        const historial = await this.db.query(`
            SELECT CAST(id AS CHAR) AS id, DATE_FORMAT(fecha_inicio,'%Y-%m-%d') AS fecha_inicio,
                   DATE_FORMAT(fecha_fin,'%Y-%m-%d') AS fecha_fin, cerrado_at,
                   JSON_EXTRACT(cierre,'$.normalidad') AS normalidad,
                   JSON_EXTRACT(cierre,'$.capital') AS capital,
                   JSON_EXTRACT(cierre,'$.corriente') AS corriente
            FROM cob_ciclos WHERE portafolio_id=? AND cerrado_at IS NOT NULL ORDER BY cerrado_at DESC,id DESC LIMIT 24
        `, [id]);
        return { portafolio, historial, abierto: abierto ? { ...abierto, avance: await this.avanceCiclo(this.db.manager, abierto) } : null };
    }

    async cerrarCiclo(usuario: number, id: string) {
        return this.db.transaction('REPEATABLE READ', async manager => {
            await this.portafolio(usuario, id, true, manager, true);
            const [ciclo] = await manager.query('SELECT id, apertura, metas FROM cob_ciclos WHERE portafolio_activo=? FOR UPDATE', [id]);
            if (!ciclo) throw new NotFoundException('El portafolio no tiene ciclo abierto.');
            const hoy = fechaHonduras().fecha;
            const cierre = await aperturaCiclo(manager, id, hoy, hoy);
            const avance = await this.avanceCiclo(manager, ciclo);
            await manager.query('UPDATE cob_ciclos SET cerrado_at=CURRENT_TIMESTAMP(6), cierre=? WHERE id=?',
                [JSON.stringify({ ...cierre, avance, segmentos: avance.segmentos }), ciclo.id]);
            return { ok: true };
        });
    }

    async cuentas(usuario: number, id: string, columna: string, pagina = '1', admin = false) {
        await this.portafolio(usuario, id, admin);
        const numero = Number(pagina);
        if (!Number.isInteger(numero) || numero < 1 || numero > 100000) throw new BadRequestException('Página inválida.');
        const parametros: string[] = [id];
        let filtro = 's.id IS NULL';
        if (columna === 'hoy') {
            filtro = filtroHoy;
            parametros.push(fechaHonduras().fecha);
        } else if (columna !== 'sin-segmento') {
            filtro = 'v.cob_segmento_id=?';
            parametros.push(this.id(columna));
        }
        const filas = await this.db.query(`${datosCuenta}
            WHERE v.cob_portafolio_id=? AND ${filtro}
            ORDER BY v.proxima_gestion IS NULL, v.proxima_gestion, v.id LIMIT 26 OFFSET ?
        `, [...parametros, (numero - 1) * 25]);
        return { items: filas.slice(0, 25), mas: filas.length > 25 };
    }

    private async cuenta(usuario: number, id: string, manager = this.db.manager, bloquear = false, admin = false) {
        await this.acceso(usuario, admin, manager);
        const [fila] = await manager.query(`${datosCuenta}
            JOIN cob_portafolios p ON p.id = v.cob_portafolio_id
            WHERE v.id=? AND (? OR p.user_id=?) ${bloquear ? 'FOR UPDATE' : ''}
        `, [this.id(id), admin, usuario]);
        if (!fila) throw new NotFoundException('Cuenta no encontrada en tus portafolios.');
        return fila;
    }

    private async telefonos(cliente: string) {
        const filas = await this.db.query<Array<{ id: string; tel: string; cod_pais: string | null; detalle: string }>>(`
            SELECT CAST(id AS CHAR) AS id, tel, cod_pais, detalle FROM telefonos_clientes
            WHERE cliente_id=? AND COALESCE(mensajes_whatsaap,1)<>0 AND COALESCE(notificaciones,1)<>0
            ORDER BY is_principal DESC,id
        `, [cliente]);
        return filas.map(fila => {
            const tel = String(fila.tel).trim();
            const digitos = tel.replace(/\D/g, '');
            const pais = String(fila.cod_pais ?? '').replace(/\D/g, '');
            const numero = '+' + (tel.startsWith('+') ? digitos : tel.startsWith('00') ? digitos.slice(2) : pais ? pais + digitos : '');
            return { id: fila.id, numero, detalle: fila.detalle };
        }).filter(fila => /^\+[1-9]\d{6,14}$/.test(fila.numero));
    }

    private renderizar(plantilla: string | null, cuenta: Record<string, unknown>,
                       extra: { pago?: { fecha: string; saldo: number | string }; vencido: number; asesor: string }) {
        const { pago, vencido, asesor } = extra;
        const texto = plantilla ?? '';
        // Compatibilidad con los formatos numerados guardados antes del selector por nombre.
        const campos = [...variablesNumeradas];
        if (/saldo vencido[^.]*\{\{\s*3\s*\}\}/i.test(texto)) campos[2] = 'saldo_vencido';
        if (/\{\{\s*4\s*\}\}\s+días de mora/i.test(texto)) campos[3] = 'dias_mora';
        if (/mi nombre es\s+\{\{\s*5\s*\}\}|le atendió\s+\{\{\s*5\s*\}\}/i.test(texto)) campos[4] = 'asesor';
        const dinero = (valor: unknown) => Number(valor).toLocaleString('es-HN', { style: 'currency', currency: 'HNL' });
        const valores: Record<string, string> = {
            cliente: String(cuenta.cliente), cuenta: String(cuenta.cod),
            cuota: pago ? Number(pago.saldo).toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—',
            fecha_pago: pago?.fecha ?? 'Sin fecha programada',
            saldo_vencido: vencido.toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
            asesor,
            saldo: dinero(cuenta.saldo_actual), mora: dinero(cuenta.mora), dias_mora: String(cuenta.dias_mora),
            proxima_gestion: String(cuenta.proxima_gestion ?? 'Sin programar'),
        };
        return texto.replace(/\{\{\s*(\w+)\s*\}\}/g, (token, clave: string) => {
            const campo = /^[1-9]\d*$/.test(clave) ? campos[Number(clave) - 1] : clave;
            return campo && Object.hasOwn(valores, campo) ? valores[campo] : token;
        });
    }

    async detalle(usuario: number, id: string, admin = false) {
        const cuenta = await this.cuenta(usuario, id, this.db.manager, false, admin);
        const [telefonos, [pago], [vencido], [actor]] = await Promise.all([
            admin ? [] : this.telefonos(cuenta.cliente_id),
            this.db.query<Array<{ fecha: string; saldo: number | string }>>(`
                SELECT DATE_FORMAT(fecha_pago, '%d/%m/%Y') AS fecha, saldo_actual AS saldo
                FROM pagos_contratos
                WHERE venta_id=? AND estado IN (1, 2) AND saldo_actual > 0 AND fecha_pago IS NOT NULL
                ORDER BY fecha_pago, id LIMIT 1
            `, [cuenta.id]),
            this.db.query(`
                SELECT COALESCE(SUM(saldo_actual), 0) AS importe FROM pagos_contratos
                WHERE venta_id=? AND saldo_actual > 0 AND (estado=2 OR (estado=1 AND fecha_pago < ?))
            `, [cuenta.id, fechaHonduras().fecha]),
            this.db.query(`
                SELECT NULLIF(TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)), '') AS nombre
                FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id WHERE u.id=?
            `, [usuario]),
        ]);
        const extra = { pago, vencido: Number(vencido?.importe ?? 0), asesor: actor?.nombre ?? '[nombre del asesor]' };
        return { cuenta, telefonos,
            mensaje: this.renderizar(cuenta.mensaje_whatsapp, cuenta, extra),
            guion: this.renderizar(cuenta.guion_llamada, cuenta, extra) };
    }

    async historial(usuario: number, id: string, antes?: string, admin = false) {
        await this.cuenta(usuario, id, this.db.manager, false, admin);
        const filas = await this.db.query<Array<{ id: string; fecha: string; titulo: string; gestiones: unknown; comentarios: unknown }>>(`
            SELECT CAST(id AS CHAR) AS id, DATE_FORMAT(fecha_gestion,'%Y-%m-%d') AS fecha,
                   titulo, gestiones, comentarios
            FROM cob_gestions WHERE venta_id=? AND (? IS NULL OR id < CAST(? AS UNSIGNED))
            ORDER BY id DESC LIMIT 31
        `, [id, antes == null ? null : this.id(antes), antes ?? null]);
        const items = filas.slice(0, 30);
        return { items, siguiente: filas.length > 30 ? items[29].id : null };
    }

    async gestion(usuario: number, id: string, body: Record<string, unknown>) {
        const operacion = this.uuid(body.operacion_id);
        const canal = String(body.canal ?? '');
        if (!canales.includes(canal)) throw new BadRequestException('Selecciona una forma de contacto.');
        const comunicacion = this.texto(body.comunicacion, 4000, true);
        const respuesta = this.texto(body.respuesta ?? '', 4000);
        const hoy = fechaHonduras().fecha;
        if (typeof body.promesa !== 'boolean') throw new BadRequestException('Indica si hubo promesa de pago.');
        const promesa = body.promesa;
        let proxima: string;
        if (promesa) {
            const fecha = this.texto(body.fecha, 10, true);
            const dia = new Date(fecha + 'T00:00:00Z');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(dia.getTime()) ||
                dia.toISOString().slice(0, 10) !== fecha || fecha <= hoy) {
                throw new BadRequestException('La promesa debe quedar programada para una fecha posterior a hoy.');
            }
            proxima = fecha;
        } else {
            const dias = body.dias;
            if (typeof dias !== 'number' || !Number.isInteger(dias) || dias < 1 || dias > 365) {
                throw new BadRequestException('Indica entre 1 y 365 días para el próximo contacto.');
            }
            const dia = new Date(hoy + 'T00:00:00Z');
            dia.setUTCDate(dia.getUTCDate() + dias);
            proxima = dia.toISOString().slice(0, 10);
        }
        return this.db.transaction(async manager => {
            const cuenta = await this.cuenta(usuario, id, manager, true);
            const [procesada] = await manager.query(`
                SELECT CAST(venta_id AS CHAR) AS venta_id, gestiones FROM cob_gestions WHERE operacion_uuid=?
            `, [operacion]);
            if (procesada) {
                const datos = typeof procesada.gestiones === 'string' ? JSON.parse(procesada.gestiones) : procesada.gestiones;
                if (procesada.venta_id !== id || String(datos?.usuario_id) !== String(usuario)) {
                    throw new ConflictException('La operación ya se utilizó.');
                }
                return { proxima_gestion: datos.proxima_gestion };
            }
            if (!await this.cicloActivo(manager, cuenta.portafolio_id, hoy, true)) {
                throw new ConflictException('El portafolio no tiene un ciclo activo.');
            }
            if (![1, 2].includes(Number(cuenta.estado)) || Number(cuenta.saldo_actual) <= 0 || !cuenta.segmento_id) {
                throw new BadRequestException('La cuenta debe tener saldo pendiente y un segmento.');
            }
            if ((body.fecha_anterior ?? null) !== cuenta.proxima_gestion) {
                throw new ConflictException('La fecha de gestión cambió. Abre de nuevo la cuenta.');
            }
            const datos = { usuario_id: String(usuario), canal, comunicacion, respuesta, promesa,
                fecha_anterior: cuenta.proxima_gestion, proxima_gestion: proxima };
            await manager.query(`
                INSERT INTO cob_gestions (venta_id,cob_portafolio_id,cob_segmento_id,estado,titulo,fecha_gestion,
                    intereses,saldo_abonado,pagando,saldo_actual,saldo_dia,gestiones,operacion_uuid,created_at,updated_at)
                VALUES (?,?,?,'2',?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            `, [id, cuenta.portafolio_id, cuenta.segmento_id, promesa ? 'Promesa de pago' : 'Seguimiento de cobro',
                hoy, 0, cuenta.total_abonado, cuenta.pagando, cuenta.saldo_actual, cuenta.pagando, JSON.stringify(datos), operacion]);
            if (promesa) {
                await manager.query(`
                    INSERT INTO promesa_pagos (venta_id,cliente_id,origen,usuario_id,fecha_anterior,
                        proxima_gestion,fecha_registro,estado,observacion_creador,observacion_cobrador)
                    VALUES (?,?,'SISTEMA',?,?,?,?,'PENDIENTE',?,?)
                `, [id, cuenta.cliente_id, usuario, cuenta.proxima_gestion, proxima, hoy, comunicacion, respuesta || null]);
            }
            await manager.query('UPDATE ventas SET proxima_gestion=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [proxima, id]);
            return { proxima_gestion: proxima };
        });
    }

    async whatsapp(usuario: number, id: string, body: Record<string, unknown>) {
        const cuenta = await this.cuenta(usuario, id);
        if (!await this.cicloActivo(this.db.manager, cuenta.portafolio_id, fechaHonduras().fecha)) {
            throw new ConflictException('El portafolio no tiene un ciclo activo.');
        }
        if (![1, 2].includes(Number(cuenta.estado)) || Number(cuenta.saldo_actual) <= 0) {
            throw new BadRequestException('La cuenta no tiene saldo pendiente.');
        }
        const operacion = this.uuid(body.operacion_id);
        const mensaje = this.texto(body.mensaje, 1024, true);
        const telefono = (await this.telefonos(cuenta.cliente_id)).find(fila => fila.id === body.telefono_id);
        if (!telefono) throw new BadRequestException('Selecciona un teléfono habilitado para avisos de WhatsApp.');
        try {
            await this.db.query(`
                INSERT INTO notificaciones_salientes (cliente_id,telefono_cliente_id,numero_destino,tipo,canal,
                    origen,usuario_id,venta_id,clave_idempotencia,contenido,estado,proveedor,creada_at,actualizada_at)
                VALUES (?,?,?,'COBRO','WHATSAPP','USUARIO',?,?,?,?,'EN_PROCESO','CHATWOOT',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
            `, [cuenta.cliente_id, telefono.id, telefono.numero, usuario, id, operacion, mensaje]);
        } catch (error) {
            if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') throw new ConflictException('Este envío ya se solicitó.');
            throw error;
        }
        let envio: Awaited<ReturnType<ChatwootService['enviarCobro']>>;
        try {
            envio = await this.chatwoot.enviarCobro(telefono.numero, mensaje);
        } catch (error) {
            const rechazo = error instanceof BadRequestException;
            await this.db.query('UPDATE notificaciones_salientes SET estado=?, error_detalle=? WHERE clave_idempotencia=?',
                [rechazo ? 'FALLIDA' : 'SIN_CONFIRMAR', rechazo ? error.message : 'Chatwoot no confirmó el envío.', operacion]);
            throw error;
        }
        await this.db.query(`
            UPDATE notificaciones_salientes SET estado='ENVIADA', cuenta_proveedor_id=?, conversacion_proveedor_id=?,
                mensaje_proveedor_id=?, enviada_at=UTC_TIMESTAMP(3) WHERE clave_idempotencia=?
        `, [envio.cuenta, envio.conversacion, envio.mensaje, operacion]);
        return { ok: true };
    }
}
