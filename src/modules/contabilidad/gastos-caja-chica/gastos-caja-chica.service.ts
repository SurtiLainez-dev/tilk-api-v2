import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';
import { PermisosService } from '../../../common/permisos/permisos.service.js';
import { CajaSesionService } from '../../caja/caja-sesion.service.js';
import { SpacesService } from '../../spaces/spaces.service.js';
import { MotorContableService } from '../motor/motor-contable.service.js';
import { centavosADinero, dineroACentavos } from '../motor/utils/dinero.util.js';
import { sufijoCuentaSucursal } from '../sucursales/codigo-sucursal.js';
import type { GastoCajaChicaDto } from './gastos-caja-chica.dto.js';

export type ContextoGastoCaja = {
    empresa: string; usuario: string; fondo: string; sucursal: string;
    caja: string | null; codigo_caja: string | null; nombre_sucursal: string; lugar: string;
};

@Injectable()
export class GastosCajaChicaService {
    constructor(
        private readonly db: DataSource,
        private readonly permisos: PermisosService,
        private readonly sesiones: CajaSesionService,
        private readonly motor: MotorContableService,
        private readonly spaces: SpacesService,
    ) {}

    async empresa(usuario: string, contabilidad: boolean) {
        if (contabilidad) await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        const [fila] = await this.db.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresa FROM users WHERE id = ? AND estado = 1', [usuario],
        );
        if (!fila?.empresa || fila.empresa === '0') throw new ForbiddenException('Usuario sin empresa activa.');
        return String(fila.empresa);
    }

    async contextoCaja(usuario: string, token: string, slug: string): Promise<ContextoGastoCaja> {
        const { data } = await this.sesiones.validarSesion(token?.trim() ?? '', usuario);
        const empresa = await this.empresa(usuario, false);
        const [caja] = await this.db.query(
            `SELECT CAST(c.id AS CHAR) caja, c.codigo codigo_caja, CAST(c.sucursal_id AS CHAR) sucursal,
                    s.nombre nombre_sucursal, s.direccion_completa lugar
             FROM cajas c JOIN sucursals s ON c.sucursal_id = s.id
             WHERE c.id = ? AND c.slug = ? AND s.empresa_contable_tk2_id = ?`, [data.caja_id, slug, empresa],
        );
        if (!caja) throw new ForbiddenException('La caja seleccionada no corresponde a tu sesión.');
        const fondos = await this.db.query(
            `SELECT CAST(id AS CHAR) id FROM caja_chicas WHERE sucursal_id = ?
             AND fecha_asignacion IS NOT NULL AND fecha_finalizacion IS NULL ORDER BY id DESC LIMIT 2`, [caja.sucursal],
        );
        if (!fondos.length) throw new NotFoundException('La sucursal no tiene una Caja Chica asignada y abierta.');
        if (fondos.length > 1) throw new ConflictException('Hay más de un fondo abierto en esta sucursal.');
        return { empresa, usuario, fondo: fondos[0].id, ...caja };
    }

    async contextoContable(usuario: string, slug: string): Promise<ContextoGastoCaja> {
        const empresa = await this.empresa(usuario, true);
        const [fondo] = await this.db.query(
            `SELECT CAST(f.id AS CHAR) fondo, CAST(s.id AS CHAR) sucursal, s.nombre nombre_sucursal, s.direccion_completa lugar
             FROM caja_chicas f JOIN sucursals s ON s.id = f.sucursal_id
             WHERE s.empresa_contable_tk2_id = ? AND (f.slug = ? OR (f.slug IS NULL AND CONCAT('caja-', f.id) = ?))`,
            [empresa, slug, slug],
        );
        if (!fondo) throw new NotFoundException('Caja Chica no encontrada.');
        return { empresa, usuario, caja: null, codigo_caja: null, ...fondo };
    }

    async tipo(em: EntityManager, ctx: ContextoGastoCaja, id: string) {
        if (BigInt(id) > 18446744073709551615n) throw new BadRequestException('Tipo de gasto inválido.');
        const [tipo] = await em.query(
            `SELECT CAST(c.id AS CHAR) cuenta, t.nombre FROM tk2_ct_tipos_gastos t
             JOIN tk2_ct_cuentas c ON c.id = t.tk2_cuenta_id AND c.empresa_id = t.empresa_id
             WHERE t.empresa_id = ? AND t.sucursal_id = ? AND t.id = ?
               AND c.rol_catalogo_gastos IS NULL AND c.activa = 1 AND c.permite_movimiento = 1 AND c.clase = 'GASTO'`, [ctx.empresa, ctx.sucursal, id],
        );
        if (!tipo) throw new BadRequestException('El tipo de gasto no está disponible para esta sucursal.');
        return tipo;
    }

    async resumen(ctx: ContextoGastoCaja, periodoId?: string) {
        const { fecha } = fechaHonduras();
        if (periodoId && (!/^[1-9]\d{0,19}$/.test(periodoId) || BigInt(periodoId) > 18446744073709551615n)) {
            throw new BadRequestException('Período inválido.');
        }
        const [[fondo], periodos, tipos] = await Promise.all([
            this.db.query(
                `SELECT nombre, CAST(CAST(total_actual AS DECIMAL(18,2)) AS CHAR) saldo,
                        DATE_FORMAT(fecha_asignacion, '%Y-%m-%d') fecha_asignacion,
                        DATE_FORMAT(fecha_finalizacion, '%Y-%m-%d') fecha_finalizacion FROM caja_chicas WHERE id = ?`, [ctx.fondo],
            ),
            this.db.query(
                `SELECT CAST(id AS CHAR) id, nombre, ejercicio, DATE_FORMAT(fecha_inicio,'%Y-%m-%d') desde,
                        DATE_FORMAT(fecha_fin,'%Y-%m-%d') hasta
                 FROM tk2_ct_periodos WHERE empresa_id = ? ORDER BY fecha_inicio DESC`, [ctx.empresa],
            ),
            this.db.query(
                `SELECT CAST(t.id AS CHAR) id, t.nombre FROM tk2_ct_tipos_gastos t
                 JOIN tk2_ct_cuentas c ON c.id = t.tk2_cuenta_id AND c.empresa_id = t.empresa_id
                 WHERE t.empresa_id = ? AND t.sucursal_id = ? AND c.activa = 1 AND c.rol_catalogo_gastos IS NULL
                   AND c.permite_movimiento = 1 AND c.clase = 'GASTO' ORDER BY t.nombre`, [ctx.empresa, ctx.sucursal],
            ),
        ]);
        const periodo = periodos.find((p: { id: string; desde: string; hasta: string }) => periodoId ? p.id === periodoId : p.desde <= fecha && p.hasta >= fecha) ?? null;
        if (periodoId && !periodo) throw new NotFoundException('Período no encontrado en la empresa.');
        const movimientosDelPeriodo = `
            FROM tk2_ct_movimientos_caja_chica m
            JOIN tk2_ct_partidas p ON p.id = m.partida_id AND p.empresa_id = m.empresa_id
            JOIN tk2_ct_gastos g ON g.id = m.gasto_id AND g.empresa_id = m.empresa_id AND g.caja_chica_id = m.caja_chica_id`;
        const filtro = `WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND p.periodo_id = ?
            AND m.tipo IN ('GASTO', 'REVERSION')`;
        const params = [ctx.empresa, ctx.fondo, periodo?.id];
        const [totales, gastos, cuentas] = periodo ? await Promise.all([
            this.db.query(
                `SELECT COUNT(*) cantidad, CAST(COALESCE(SUM(CASE WHEN m.tipo = 'GASTO'
                    THEN m.importe ELSE -m.importe END), 0) AS CHAR) gastado
                 ${movimientosDelPeriodo} ${filtro}`, params,
            ),
            this.db.query(
                `SELECT CAST(m.id AS CHAR) id, CAST(g.id AS CHAR) gasto_id, DATE_FORMAT(m.fecha,'%Y-%m-%d') fecha,
                        COALESCE(m.observacion, g.detalle) detalle, g.referencia, m.tipo movimiento,
                        CAST(m.importe AS CHAR) importe, g.estado, t.nombre tipo, pr.nombre proveedor,
                        p.correlativo partida, CAST(g.recibo_pago_id AS CHAR) recibo_id, (g.comprobante IS NOT NULL) tiene_pdf
                 ${movimientosDelPeriodo}
                 JOIN tk2_ct_tipos_gastos t ON t.id = g.tipo_gasto_id AND t.empresa_id = g.empresa_id
                 LEFT JOIN proveedors pr ON pr.id = g.proveedor_id
                 ${filtro} ORDER BY m.fecha DESC, m.id DESC LIMIT 100`, params,
            ),
            this.db.query(
                `SELECT CAST(c.id AS CHAR) id, c.codigo, COALESCE(madre.nombre, c.nombre) nombre,
                        CAST(SUM(CASE WHEN m.tipo = 'GASTO' THEN l.debe ELSE 0 END) AS CHAR) gastos,
                        CAST(SUM(CASE WHEN m.tipo = 'REVERSION' THEN l.haber ELSE 0 END) AS CHAR) reversiones,
                        CAST(SUM(l.debe - l.haber) AS CHAR) neto
                 ${movimientosDelPeriodo}
                 JOIN tk2_ct_movimientos l ON l.partida_id = p.id AND l.empresa_id = p.empresa_id
                 JOIN tk2_ct_cuentas c ON c.id = l.cuenta_id AND c.empresa_id = l.empresa_id AND c.clase = 'GASTO'
                 LEFT JOIN tk2_ct_cuentas madre ON madre.id = c.padre_id AND madre.empresa_id = c.empresa_id
                 ${filtro}
                 GROUP BY c.id, c.codigo, c.nombre, madre.nombre ORDER BY c.codigo`, params,
            ),
        ]) : [[{ cantidad: 0, gastado: '0.00' }], [], []];
        return { fondo, periodo, periodos, tipos, gastos, cuentas, ...totales[0], sucursal: ctx.nombre_sucursal };
    }

    async proveedores(termino: string) {
        const literal = termino.trim().slice(0, 80).replace(/[!%_]/g, c => '!' + c);
        return this.db.query(
            `SELECT CAST(id AS CHAR) id, nombre, rtn FROM proveedors
             WHERE nombre LIKE ? ESCAPE '!' OR rtn LIKE ? ESCAPE '!' ORDER BY nombre LIMIT 35`,
            ['%' + literal + '%', '%' + literal + '%'],
        );
    }

    async registrar(ctx: ContextoGastoCaja, dto: GastoCajaChicaDto, pdf?: Buffer) {
        if (Boolean(pdf) === Boolean(dto.recibo_id)) throw new BadRequestException('Adjunta un PDF o elige un recibo aprobado.');
        const importe = centavosADinero(dineroACentavos(dto.importe));
        if (importe === '0.00') throw new BadRequestException('El importe debe ser mayor que cero.');
        const clave = 'GASTO_CAJA_CHICA:' + dto.operacion.toLowerCase();
        const proveedorId = dto.proveedor_id ?? null;
        const huella = createHash('sha256').update(JSON.stringify([
            ctx.fondo, ctx.usuario, ctx.caja, dto.tipo_gasto_id, proveedorId, importe, dto.detalle.trim(),
            dto.referencia?.trim() || null, dto.recibo_id ?? null, pdf ? createHash('sha256').update(pdf).digest('hex') : null,
        ])).digest('hex');
        const operacion = clave + ':' + huella;
        const { fecha } = fechaHonduras();
        let archivo: string | null = null;
        let escrituraIntentada = false;
        try {
            return await this.db.transaction('READ COMMITTED', async em => {
                await em.query('SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE', [ctx.empresa]);
                const [ya] = await em.query(
                    `SELECT correlativo, clave_operacion FROM tk2_ct_partidas WHERE empresa_id = ? AND LEFT(clave_operacion, ?) = ?`,
                    [ctx.empresa, clave.length + 1, clave + ':'],
                );
                if (ya) {
                    if (ya.clave_operacion !== operacion) throw new ConflictException('El registro ya se intentó con otros datos.');
                    return { partida: ya.correlativo };
                }
                const [fondo] = await em.query(
                    `SELECT fecha_asignacion, fecha_finalizacion, CAST(CAST(total_actual AS DECIMAL(18,2)) AS CHAR) saldo
                     FROM caja_chicas WHERE id = ? AND sucursal_id = ? FOR UPDATE`, [ctx.fondo, ctx.sucursal],
                );
                if (!fondo?.fecha_asignacion || fondo.fecha_finalizacion) throw new ConflictException('La Caja Chica debe estar abierta.');
                const diferencia = dineroACentavos(fondo.saldo ?? '0') - dineroACentavos(importe);
                if (diferencia < 0n) throw new ConflictException('La Caja Chica no tiene saldo suficiente.');
                const tipo = await this.tipo(em, ctx, dto.tipo_gasto_id);
                if (proveedorId !== null) {
                    const [proveedor] = await em.query('SELECT id FROM proveedors WHERE id = ?', [proveedorId]);
                    if (!proveedor) throw new BadRequestException('Proveedor no encontrado.');
                }
                if (dto.recibo_id) {
                    const [recibo] = await em.query(
                        `SELECT r.id FROM tk2_ct_recibos_pago r LEFT JOIN tk2_ct_gastos g ON g.recibo_pago_id = r.id
                         WHERE r.id = ? AND r.empresa_id = ? AND r.caja_chica_id = ?
                         AND r.tipo_gasto_id = ? AND r.importe = ? AND r.estado = 'APROBADO' AND g.id IS NULL FOR UPDATE`,
                        [dto.recibo_id, ctx.empresa, ctx.fondo, dto.tipo_gasto_id, importe],
                    );
                    if (!recibo) throw new ConflictException('El recibo debe estar aprobado, libre y coincidir con el fondo, tipo e importe.');
                }
                const codigo = '1.1.01.002' + sufijoCuentaSucursal(ctx.sucursal) + '.C' + BigInt(ctx.fondo).toString(36).toUpperCase();
                const [efectivo] = await em.query(
                    `SELECT CAST(id AS CHAR) id FROM tk2_ct_cuentas
                     WHERE empresa_id = ? AND codigo = ? AND activa = 1 AND permite_movimiento = 1 AND clase = 'ACTIVO'`,
                    [ctx.empresa, codigo],
                );
                if (!efectivo) throw new ConflictException('Falta configurar la cuenta contable de Caja Chica.');
                if (pdf) {
                    archivo = 'caja-chica/tk2/' + randomUUID() + '.pdf';
                    await this.spaces.getCliente().send(new PutObjectCommand({
                        Bucket: this.spaces.getBucket(), Key: archivo, Body: pdf, ContentType: 'application/pdf', ACL: 'private',
                    }));
                }
                const partida = await this.motor.registrarPartida({
                    empresaId: ctx.empresa, usuarioId: ctx.usuario, sucursalId: ctx.sucursal, fecha,
                    concepto: dto.detalle.trim(), modulo: 'CAJA_CHICA', tipoOperacion: 'GASTO',
                    referencia: dto.referencia?.trim() || 'caja-' + ctx.fondo, claveOperacion: operacion,
                    movimientos: [{ cuentaId: tipo.cuenta, debe: importe }, { cuentaId: efectivo.id, haber: importe }],
                }, em);
                await em.query(
                    `INSERT INTO tk2_ct_gastos
                         (empresa_id, caja_chica_id, tipo_gasto_id, proveedor_id, partida_id, fecha,
                          detalle, comprobante, referencia, recibo_pago_id, importe, created_by)
                     SELECT ?, ?, ?, ?, id, ?, ?, ?, ?, ?, ?, ? FROM tk2_ct_partidas WHERE empresa_id = ? AND slug = ?`,
                    [ctx.empresa, ctx.fondo, dto.tipo_gasto_id, proveedorId, fecha, dto.detalle.trim(), archivo,
                        dto.referencia?.trim() || null, dto.recibo_id ?? null, importe, ctx.usuario, ctx.empresa, partida.slug],
                );
                await em.query(
                    `INSERT INTO tk2_ct_movimientos_caja_chica
                         (empresa_id, caja_chica_id, caja_general_id, gasto_id, partida_id, tipo, importe, saldo_anterior, saldo_posterior, fecha, created_by)
                     SELECT empresa_id, caja_chica_id, ?, id, partida_id, 'GASTO', importe, ?, ?, fecha, created_by
                     FROM tk2_ct_gastos WHERE empresa_id = ? AND partida_id = (SELECT id FROM tk2_ct_partidas WHERE slug = ?)`,
                    [ctx.caja, fondo.saldo, centavosADinero(diferencia), ctx.empresa, partida.slug],
                );
                await em.query('UPDATE caja_chicas SET total_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    [centavosADinero(diferencia), ctx.fondo]);
                escrituraIntentada = true;
                return { partida: partida.correlativo };
            });
        } catch (error) {
            // Si el resultado del COMMIT es incierto, se conserva el comprobante.
            if (archivo && !escrituraIntentada) await this.spaces.getCliente().send(new DeleteObjectCommand({
                Bucket: this.spaces.getBucket(), Key: archivo,
            })).catch(() => {});
            throw error;
        }
    }

    async comprobante(ctx: ContextoGastoCaja, id: string) {
        const [fila] = await this.db.query(
            'SELECT comprobante FROM tk2_ct_gastos WHERE empresa_id = ? AND caja_chica_id = ? AND id = ?',
            [ctx.empresa, ctx.fondo, id],
        );
        if (!fila?.comprobante) throw new NotFoundException('Comprobante escaneado no disponible.');
        return { url: await this.spaces.generarUrlFirmada(fila.comprobante, 300) };
    }
}



