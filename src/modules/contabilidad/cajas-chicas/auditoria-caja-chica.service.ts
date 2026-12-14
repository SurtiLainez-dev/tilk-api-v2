import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';
import { SpacesService } from '../../spaces/spaces.service.js';
import { PartidasService } from '../partidas/partidas.service.js';
import { MotorContableService } from '../motor/motor-contable.service.js';
import { centavosADinero, dineroACentavos } from '../motor/utils/dinero.util.js';
import { sufijoCuentaSucursal } from '../sucursales/codigo-sucursal.js';
import { CajasChicasConsultaService } from './cajas-chicas.service.js';
import { FondeoCajaChicaService } from './fondeo.service.js';

@Injectable()
export class AuditoriaCajaChicaService {
    constructor(
        private readonly db: DataSource,
        private readonly consulta: CajasChicasConsultaService,
        private readonly fondeo: FondeoCajaChicaService,
        private readonly motor: MotorContableService,
        private readonly spaces: SpacesService,
        private readonly partidas: PartidasService,
    ) {}

    listar(usuario: string) {
        return this.consulta.listar(usuario, 'auditoria');
    }

    private async contexto(em: EntityManager, empresa: string, slug: string, bloquear = false) {
        if (bloquear) await this.fondeo.bloquearEmpresa(em, empresa);
        const fondo = await this.consulta.fondo(empresa, slug, em, bloquear);
        const asignacion = await this.consulta.asignacionActual(em, empresa, fondo.id);
        return { fondo, asignacion };
    }

    private async movimientos(em: EntityManager, empresa: string, fondo: string, asignacion: string) {
        return em.query(
            `SELECT CAST(m.id AS CHAR) id, m.tipo, DATE_FORMAT(m.fecha, '%Y-%m-%d') fecha,
                    CAST(m.importe AS CHAR) importe, m.observacion, g.detalle, (g.recibo_pago_id IS NOT NULL) tiene_recibo, tg.nombre tipo_gasto,
                    pr.nombre proveedor, g.estado estado_gasto, (NULLIF(g.comprobante, '') IS NOT NULL) tiene_comprobante,
                    p.correlativo partida, p0.correlativo partida_original, cuenta.codigo cuenta_gasto,
                    DATE_FORMAT(m.revisado_at, '%Y-%m-%d %H:%i:%s') revisado_at, u.usuario revisado_por
             FROM tk2_ct_movimientos_caja_chica m
             JOIN tk2_ct_partidas p ON p.empresa_id = m.empresa_id AND p.id = m.partida_id
             LEFT JOIN tk2_ct_partidas p0 ON p0.empresa_id = p.empresa_id AND p0.id = p.partida_original_id
             LEFT JOIN tk2_ct_gastos g ON g.empresa_id = m.empresa_id AND g.id = m.gasto_id
             LEFT JOIN tk2_ct_tipos_gastos tg ON tg.empresa_id = g.empresa_id AND tg.id = g.tipo_gasto_id
             LEFT JOIN tk2_ct_cuentas cuenta ON cuenta.empresa_id = tg.empresa_id AND cuenta.id = tg.tk2_cuenta_id
             LEFT JOIN proveedors pr ON pr.id = g.proveedor_id
             LEFT JOIN users u ON u.id = m.revisado_user_at
             WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.id >= ? ORDER BY m.id`,
            [empresa, fondo, asignacion],
        );
    }

    async detalle(usuario: string, slug: string) {
        const empresa = await this.consulta.empresa(usuario, 'auditoria');
        return this.db.transaction('REPEATABLE READ', async em => {
            const { fondo, asignacion } = await this.contexto(em, empresa, slug);
            const movimientos = asignacion ? await this.movimientos(em, empresa, fondo.id, asignacion.id) : [];
            const [cierre] = asignacion ? await em.query(
                `SELECT c.comentario, CAST(c.sobrante AS CHAR) sobrante, c.cerrado_at,
                        p.correlativo partida, u.usuario cerrado_por, d.codigo destino
                 FROM tk2_ct_cierres_caja_chica c JOIN cajas d ON d.id = c.caja_general_id
                 JOIN users u ON u.id = c.cerrado_por
                 LEFT JOIN tk2_ct_partidas p ON p.empresa_id = c.empresa_id AND p.id = c.partida_id
                 WHERE c.empresa_id = ? AND c.asignacion_id = ?`, [empresa, asignacion.id],
            ) : [];
            const destinos = await em.query(
                'SELECT slug, codigo, num_caja FROM cajas WHERE sucursal_id = ? AND activa = 1 AND slug IS NOT NULL ORDER BY num_caja',
                [fondo.sucursal_id],
            );
            return { fondo, asignacion, movimientos, destinos, cierre, hoy: fechaHonduras().fecha };
        });
    }

    private async partida(usuario: string, slug: string, id: string) {
        this.validarId(id);
        const empresa = await this.consulta.empresa(usuario, 'auditoria');
        const fondo = await this.consulta.fondo(empresa, slug);
        const [fila] = await this.db.query(
            `SELECT CAST(m.partida_id AS CHAR) id, p.slug, g.comprobante
             FROM tk2_ct_movimientos_caja_chica m JOIN tk2_ct_partidas p ON p.empresa_id = m.empresa_id AND p.id = m.partida_id LEFT JOIN tk2_ct_gastos g
               ON g.empresa_id = m.empresa_id AND g.id = m.gasto_id
             WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.id = ?`, [empresa, fondo.id, id],
        );
        if (!fila) throw new NotFoundException('Movimiento no encontrado.');
        return { empresa, ...fila };
    }

    async comprobante(usuario: string, slug: string, id: string) {
        const { comprobante } = await this.partida(usuario, slug, id);
        if (!comprobante) throw new NotFoundException('Comprobante no disponible.');
        return { url: await this.spaces.generarUrlFirmada(comprobante, 300) };
    }

    async documentoPartida(usuario: string, slug: string, id: string) {
        const partida = await this.partida(usuario, slug, id);
        return this.partidas.detalleEmpresa(partida.empresa, partida.slug);
    }

    async lineas(usuario: string, slug: string, id: string) {
        const partida = await this.partida(usuario, slug, id);
        return this.db.query(
            `SELECT c.codigo, c.nombre, CAST(m.debe AS CHAR) debe, CAST(m.haber AS CHAR) haber
             FROM tk2_ct_movimientos m JOIN tk2_ct_cuentas c ON c.empresa_id = m.empresa_id AND c.id = m.cuenta_id
             WHERE m.empresa_id = ? AND m.partida_id = ? ORDER BY m.id`, [partida.empresa, partida.id],
        );
    }

    async comentarios(usuario: string, slug: string, id: string) {
        await this.partida(usuario, slug, id);
        return this.db.query(
            `SELECT CAST(c.id AS CHAR) id, CAST(c.usuario_id AS CHAR) usuario_id, u.usuario autor,
                    c.comentario, DATE_FORMAT(c.created_at, '%Y-%m-%d %H:%i:%s') fecha
             FROM tk2_ct_comentarios_caja_chica c LEFT JOIN users u ON u.id = c.usuario_id
             WHERE c.movimiento_id = ? ORDER BY c.id`, [id],
        );
    }

    async comentar(usuario: string, slug: string, id: string, comentario: string) {
        await this.partida(usuario, slug, id);
        await this.db.query(
            'INSERT INTO tk2_ct_comentarios_caja_chica (movimiento_id, usuario_id, comentario) VALUES (?, ?, ?)',
            [id, usuario, comentario],
        );
        return { guardado: true };
    }

    private validarId(id: string) {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('Identificador inválido.');
        }
    }

    async revisar(usuario: string, slug: string, id: string, revisado: boolean) {
        this.validarId(id);
        const empresa = await this.consulta.empresa(usuario, 'auditoria');
        return this.db.transaction('READ COMMITTED', async em => {
            const { fondo, asignacion } = await this.contexto(em, empresa, slug, true);
            if (!asignacion || fondo.fecha_finalizacion) throw new ConflictException('La asignación no está abierta.');
            const [mov] = await em.query(
                'SELECT gasto_id, tipo FROM tk2_ct_movimientos_caja_chica WHERE empresa_id = ? AND caja_chica_id = ? AND id = ? AND id >= ?',
                [empresa, fondo.id, id, asignacion.id],
            );
            if (!mov) throw new NotFoundException('Movimiento fuera de la asignación.');
            await em.query(
                'UPDATE tk2_ct_movimientos_caja_chica SET revisado_at = IF(?, NOW(), NULL), revisado_user_at = ? WHERE id = ?',
                [revisado, revisado ? usuario : null, id],
            );
            if (mov.tipo === 'GASTO') {
                await em.query('UPDATE tk2_ct_gastos SET revisado_at = IF(?, NOW(), NULL), revisado_por = ? WHERE empresa_id = ? AND id = ?',
                    [revisado, revisado ? usuario : null, empresa, mov.gasto_id]);
            }
            return { revisado };
        });
    }

    async cerrar(usuario: string, slug: string, asignacionId: string, destino: string, comentario: string) {
        this.validarId(asignacionId);
        const empresa = await this.consulta.empresa(usuario, 'auditoria');
        return this.db.transaction('READ COMMITTED', async em => {
            const { fondo, asignacion } = await this.contexto(em, empresa, slug, true);
            if (asignacion?.id !== asignacionId) throw new ConflictException('La asignación cambió. Actualiza la pantalla.');
            const [previo] = await em.query(
                'SELECT asignacion_id FROM tk2_ct_cierres_caja_chica WHERE empresa_id = ? AND asignacion_id = ?', [empresa, asignacionId],
            );
            if (previo) return { cerrado: true };
            const { fecha } = fechaHonduras();
            if (fondo.fecha_finalizacion || !asignacion.fecha_cierre_programada || fecha <= asignacion.fecha_cierre_programada) {
                throw new ConflictException('El cierre se habilita después de la fecha programada.');
            }
            const [pendiente] = await em.query(
                `SELECT id FROM tk2_ct_movimientos_caja_chica
                 WHERE empresa_id = ? AND caja_chica_id = ? AND id >= ? AND (revisado_at IS NULL OR revisado_user_at IS NULL) LIMIT 1`,
                [empresa, fondo.id, asignacionId],
            );
            if (pendiente) throw new ConflictException('Todavía hay movimientos por revisar.');
            const caja = await this.fondeo.cajaOrigen(em, destino, fondo.sucursal_id);
            await this.fondeo.verificarCierre(em, caja.id, fecha);
            const sobrante = dineroACentavos(fondo.total_actual ?? '0');
            const [ultimo] = await em.query(
                `SELECT CAST(saldo_posterior AS CHAR) saldo FROM tk2_ct_movimientos_caja_chica
                 WHERE empresa_id = ? AND caja_chica_id = ? AND id >= ? ORDER BY id DESC LIMIT 1`,
                [empresa, fondo.id, asignacionId],
            );
            if (!ultimo || dineroACentavos(ultimo.saldo) !== sobrante) {
                throw new ConflictException('El saldo actual difiere del historial TK2. Concilia la caja antes de cerrar.');
            }
            const importe = centavosADinero(sobrante);
            const total = dineroACentavos(caja.total) + sobrante;
            if (total > 9999999999n) throw new BadRequestException('El saldo supera el límite de Caja General.');
            const clave = 'CAJA_CHICA_CIERRE:' + asignacionId;
            let partidaId: string | null = null;
            let referencia = clave;
            if (sobrante > 0n) {
                const sufijo = sufijoCuentaSucursal(fondo.sucursal_id);
                const chica = '1.1.01.002' + sufijo + '.C' + BigInt(fondo.id).toString(36).toUpperCase();
                const general = '1.1.01.001' + sufijo + '.C' + BigInt(caja.id).toString(36).toUpperCase();
                const cuentas: { id: string; codigo: string }[] = await em.query(
                    'SELECT CAST(id AS CHAR) id, codigo FROM tk2_ct_cuentas WHERE empresa_id = ? AND codigo IN (?, ?) AND activa = 1 AND permite_movimiento = 1',
                    [empresa, chica, general],
                );
                const origen = cuentas.find(cuenta => cuenta.codigo === chica);
                const destinoContable = cuentas.find(cuenta => cuenta.codigo === general);
                if (!origen || !destinoContable) throw new ConflictException('Faltan las cuentas contables de las cajas.');
                const partida = await this.motor.registrarPartida({
                    empresaId: empresa, usuarioId: usuario, sucursalId: fondo.sucursal_id, fecha,
                    concepto: 'Devolución de sobrante por cierre de Caja Chica: ' + fondo.nombre,
                    modulo: 'CAJA_CHICA', tipoOperacion: 'CIERRE', referencia: fondo.slug, claveOperacion: clave,
                    movimientos: [{ cuentaId: destinoContable.id, debe: importe }, { cuentaId: origen.id, haber: importe }],
                }, em);
                const [fila] = await em.query('SELECT CAST(id AS CHAR) id FROM tk2_ct_partidas WHERE empresa_id = ? AND slug = ?', [empresa, partida.slug]);
                partidaId = fila.id;
                referencia = partida.correlativo;
            }
            await this.fondeo.historialGeneral(em, caja.id, importe, referencia, fecha, true);
            await em.query('UPDATE cajas SET total = ?, updated_at = NOW() WHERE id = ?', [centavosADinero(total), caja.id]);
            await em.query('UPDATE caja_chicas SET total_actual = 0, fecha_finalizacion = ?, updated_at = NOW() WHERE id = ?', [fecha, fondo.id]);
            await em.query(
                `INSERT INTO tk2_ct_cierres_caja_chica (asignacion_id, empresa_id, caja_general_id, partida_id, sobrante, comentario, cerrado_por)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`, [asignacionId, empresa, caja.id, partidaId, importe, comentario, usuario],
            );
            return { cerrado: true };
        });
    }
}
