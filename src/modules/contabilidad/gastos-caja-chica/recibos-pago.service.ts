import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DataSource, type EntityManager } from 'typeorm';
import { MailService } from '../../../common/mail/mail.service.js';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';
import { centavosADinero, dineroACentavos } from '../motor/utils/dinero.util.js';
import { GastosCajaChicaService, type ContextoGastoCaja } from './gastos-caja-chica.service.js';
import type { ResolverReciboDto, SolicitarReciboDto } from './gastos-caja-chica.dto.js';

const destinatarios = [
    'contabilidad@grupolainez.com',
    'tito_santos@grupolainez.com',
    'marlon_santos@grupolainez.com',
    'williams_santos@grupolainez.com',
];
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class RecibosPagoService {
    private readonly logger = new Logger(RecibosPagoService.name);
    constructor(private readonly db: DataSource, private readonly gastos: GastosCajaChicaService,
        private readonly mail: MailService, private readonly config: ConfigService) {}

    private consultar(em: EntityManager, filtro: string, params: string[], limite = 100, offset = 0, incluirAuditoria = false) {
        return em.query(
            `SELECT CAST(r.id AS CHAR) id, r.correlativo, r.estado, r.notificacion, r.beneficiario,
                    r.pagado_por, r.concepto, r.lugar, CAST(r.importe AS CHAR) importe,
                    DATE_FORMAT(r.fecha,'%Y-%m-%d') fecha, CAST(r.tipo_gasto_id AS CHAR) tipo_gasto_id,
                    r.comentario, DATE_FORMAT(r.resuelto_at,'%Y-%m-%d %H:%i:%s') resuelto_at,
                    t.nombre tipo, c.codigo caja, s.nombre sucursal, u.usuario solicitante,
                    a.usuario autorizador, CAST(g.id AS CHAR) gasto_id ${incluirAuditoria ? ', CAST(r.auditoria AS CHAR) auditoria' : ''}
             FROM tk2_ct_recibos_pago r
             JOIN tk2_ct_tipos_gastos t ON t.id = r.tipo_gasto_id
             JOIN cajas c ON c.id = r.caja_general_id JOIN sucursals s ON s.id = c.sucursal_id
             JOIN users u ON u.id = r.solicitado_por LEFT JOIN users a ON a.id = r.resuelto_por
             LEFT JOIN tk2_ct_gastos g ON g.recibo_pago_id = r.id
             WHERE ${filtro} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, limite, offset]);
    }

    listarCaja(ctx: ContextoGastoCaja) {
        return this.consultar(this.db.manager, 'r.empresa_id = ? AND r.caja_chica_id = ?', [ctx.empresa, ctx.fondo]);
    }

    async listar(usuario: string, estado = '', pagina = '1') {
        const empresa = await this.gastos.empresa(usuario, true);
        if (estado && !['PENDIENTE', 'APROBADO', 'RECHAZADO'].includes(estado)) throw new BadRequestException('Estado inválido.');
        if (!/^[1-9]\d{0,4}$/.test(pagina)) throw new BadRequestException('Página inválida.');
        const filas = await this.consultar(this.db.manager, 'r.empresa_id = ?' + (estado ? ' AND r.estado = ?' : ''),
            estado ? [empresa, estado] : [empresa], 31, (Number(pagina) - 1) * 30);
        return { recibos: filas.slice(0, 30), siguiente: filas.length > 30 };
    }

    async solicitar(ctx: ContextoGastoCaja, dto: SolicitarReciboDto, nombreUsuario: string) {
        if (!ctx.caja) throw new BadRequestException('Se requiere una caja de origen.');
        const importe = centavosADinero(dineroACentavos(dto.importe));
        if (importe === '0.00') throw new BadRequestException('El importe debe ser mayor que cero.');
        const { fecha } = fechaHonduras();
        const token = randomBytes(32).toString('hex');
        const operacion = dto.operacion.toLowerCase();
        const beneficiario = dto.beneficiario.trim();
        const pagadoPor = dto.pagado_por.trim();
        const concepto = dto.concepto.trim();
        const lugar = (ctx.lugar?.trim() || ctx.nombre_sucursal).slice(0, 160);
        const resultado = await this.db.transaction(async em => {
            await em.query('SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE', [ctx.empresa]);
            const [previo] = await em.query(
                `SELECT CAST(id AS CHAR) id, correlativo, notificacion, CAST(caja_general_id AS CHAR) caja,
                        CAST(solicitado_por AS CHAR) usuario, CAST(tipo_gasto_id AS CHAR) tipo, CAST(importe AS CHAR) importe,
                        beneficiario, pagado_por, concepto FROM tk2_ct_recibos_pago WHERE empresa_id = ? AND operacion = ?`,
                [ctx.empresa, operacion]);
            if (previo) {
                if (previo.caja !== ctx.caja || previo.usuario !== ctx.usuario || previo.tipo !== dto.tipo_gasto_id ||
                    previo.importe !== importe || previo.beneficiario !== beneficiario || previo.pagado_por !== pagadoPor || previo.concepto !== concepto) {
                    throw new ConflictException('La solicitud ya se registró con otros datos.');
                }
                return { id: previo.id, correlativo: previo.correlativo, notificacion: previo.notificacion, nuevo: false };
            }
            const [fondo] = await em.query('SELECT fecha_asignacion, fecha_finalizacion FROM caja_chicas WHERE id = ? FOR UPDATE', [ctx.fondo]);
            if (!fondo?.fecha_asignacion || fondo.fecha_finalizacion) throw new ConflictException('La Caja Chica debe estar abierta.');
            await this.gastos.tipo(em, ctx, dto.tipo_gasto_id);
            await em.query(
                `INSERT INTO tk2_ct_recibos_pago
                   (empresa_id, caja_chica_id, caja_general_id, tipo_gasto_id, solicitado_por, operacion, token_hash,
                    token_expira, beneficiario, pagado_por, concepto, lugar, fecha, importe)
                 VALUES (?, ?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 72 HOUR), ?, ?, ?, ?, ?, ?)`,
                [ctx.empresa, ctx.fondo, ctx.caja, dto.tipo_gasto_id, ctx.usuario, operacion, hash(token),
                    beneficiario, pagadoPor, concepto, lugar, fecha, importe]);
            const [{ id }] = await em.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            const correlativo = 'RP-' + fecha.slice(0, 4) + '-' + id.padStart(8, '0');
            await em.query('UPDATE tk2_ct_recibos_pago SET correlativo = ? WHERE id = ?', [correlativo, id]);
            return { id, correlativo, notificacion: 'PENDIENTE', nuevo: true };
        });
        if (resultado.nuevo) void this.notificar(resultado.id, resultado.correlativo, token, ctx, nombreUsuario, importe)
            .catch(() => this.logger.error('No fue posible actualizar la notificación del recibo ' + resultado.correlativo));
        const { id, correlativo, notificacion } = resultado;
        return { id, correlativo, notificacion };
    }

    private async notificar(id: string, correlativo: string, token: string, ctx: ContextoGastoCaja, usuario: string, importe: string) {
        let estado = 'ERROR';
        try {
            const url = new URL('/surtilainez/aprobar-recibo', this.config.get('TILK_FRONTEND_URL', 'https://app.tilk.cloud'));
            if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) throw new Error('URL inválida');
            url.hash = token;
            const template = await readFile(new URL('../../../common/mail/templates/solicitud-recibo-pago.html', import.meta.url), 'utf8');
            const valores: Record<string,string> = { USUARIO: usuario, RECIBO: correlativo, CAJA: ctx.codigo_caja ?? '',
                SUCURSAL: ctx.nombre_sucursal, IMPORTE: importe, URL: url.href };
            const entidades: Record<string,string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
            const html = template.replace(/\{\{([A-Z]+)\}\}/g, (_, key: string) =>
                (valores[key] ?? '').replace(/[&<>"']/g, c => entidades[c]));
            const envios = await Promise.allSettled(destinatarios.map(destino =>
                this.mail.enviarCorreo(destino, 'Surtidora Lainez · Solicitud ' + correlativo, html)));
            const exitos = envios.filter(e => e.status === 'fulfilled').length;
            estado = exitos === destinatarios.length ? 'ENVIADA' : exitos ? 'PARCIAL' : 'ERROR';
        } catch {
            this.logger.warn('Falló la notificación del recibo ' + correlativo);
        }
        await this.db.query('UPDATE tk2_ct_recibos_pago SET notificacion = ? WHERE id = ?', [estado, id]);
    }

    async enlace(token: string) {
        const [recibo] = await this.consultar(this.db.manager,
            'r.token_hash = ? AND r.token_expira > UTC_TIMESTAMP()', [hash(token)], 1);
        if (!recibo) throw new NotFoundException('Enlace inválido o vencido.');
        return this.detalleEnlace(recibo);
    }

    private detalleEnlace(recibo: Record<string, unknown>) {
        const { id, correlativo, estado, beneficiario, pagado_por, concepto, lugar, importe,
            fecha, tipo, caja, sucursal, solicitante, autorizador, resuelto_at, comentario } = recibo;
        return { id, correlativo, estado, beneficiario, pagado_por, concepto, lugar, importe,
            fecha, tipo, caja, sucursal, solicitante, autorizador, resuelto_at, comentario };
    }

    async resolver(usuario: string, id: string, dto: ResolverReciboDto, ip: string, ua: string, token?: string) {
        const empresa = await this.gastos.empresa(usuario, !token);
        return this.db.transaction(async em => {
            const contexto = token ? ' AND token_hash = ? AND token_expira > UTC_TIMESTAMP()' : '';
            const [fila] = await em.query('SELECT estado FROM tk2_ct_recibos_pago WHERE empresa_id = ? AND id = ?' + contexto + ' FOR UPDATE',
                token ? [empresa, id, hash(token)] : [empresa, id]);
            if (!fila) throw new NotFoundException('Recibo no encontrado o enlace vencido.');
            if (fila.estado === 'PENDIENTE') {
                const { fecha, hora, fecha_hora } = fechaHonduras();
                const auditoria = { ip, dispositivo: /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'Móvil' : ua ? 'Computadora' : 'Desconocido',
                    sistema_operativo: ua.match(/Android|iPhone|iPad|Windows|Mac OS X|Linux/i)?.[0] ?? 'Desconocido',
                    agente: ua, instante_utc: fecha_hora, zona_horaria: 'America/Tegucigalpa', canal: token ? 'ENLACE' : 'CONTABILIDAD' };
                await em.query(
                    `UPDATE tk2_ct_recibos_pago SET estado = ?, resuelto_por = ?, resuelto_at = ?, comentario = ?, auditoria = ?
                     WHERE empresa_id = ? AND id = ?`,
                    [dto.estado, usuario, fecha + ' ' + hora, dto.comentario.trim(), JSON.stringify(auditoria), empresa, id]);
            }
            const [recibo] = await this.consultar(em, 'r.empresa_id = ? AND r.id = ?', [empresa, id], 1);
            return token ? this.detalleEnlace(recibo) : recibo;
        });
    }

    async paraImprimirMovimiento(empresa: string, id: string, slug: string) {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) throw new NotFoundException('Recibo no encontrado.');
        const [mov] = await this.db.query(
            `SELECT CAST(g.recibo_pago_id AS CHAR) recibo, CAST(f.id AS CHAR) fondo
             FROM tk2_ct_movimientos_caja_chica m
             JOIN tk2_ct_gastos g ON g.empresa_id = m.empresa_id AND g.id = m.gasto_id
             JOIN caja_chicas f ON f.id = m.caja_chica_id
             JOIN sucursals s ON s.id = f.sucursal_id AND s.empresa_contable_tk2_id = m.empresa_id
             WHERE m.empresa_id = ? AND m.id = ? AND COALESCE(f.slug, CONCAT('caja-', f.id)) = ?`,
            [empresa, id, slug],
        );
        if (!mov?.recibo) throw new NotFoundException('Recibo no encontrado.');
        return this.paraImprimir(empresa, mov.recibo, mov.fondo);
    }

    async paraImprimir(empresa: string, id: string, fondo?: string) {
        const [recibo] = await this.consultar(this.db.manager,
            "r.empresa_id = ? AND r.id = ? AND r.estado = 'APROBADO'" + (fondo ? ' AND r.caja_chica_id = ?' : ''),
            fondo ? [empresa, id, fondo] : [empresa, id], 1, 0, true);
        if (!recibo) throw new NotFoundException('Recibo aprobado no encontrado.');
        return recibo;
    }
}







