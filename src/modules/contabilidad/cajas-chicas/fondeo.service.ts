import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';
import { MotorContableService } from '../motor/motor-contable.service.js';
import { centavosADinero, dineroACentavos } from '../motor/utils/dinero.util.js';
import { sufijoCuentaSucursal } from '../sucursales/codigo-sucursal.js';
import { CajasChicasConsultaService } from './cajas-chicas.service.js';
import type { FondearCajaChicaDto } from './fondeo.dto.js';

@Injectable()
export class FondeoCajaChicaService {
    constructor(
        private readonly db: DataSource,
        private readonly consulta: CajasChicasConsultaService,
        private readonly motor: MotorContableService,
    ) {}

    async origenes(usuario: string, slug: string) {
        const empresa = await this.consulta.empresa(usuario);
        const fondo = await this.consulta.fondo(empresa, slug);
        return this.db.query(
            `SELECT c.slug, c.codigo, c.num_caja, CAST(CAST(c.total AS DECIMAL(18,2)) AS CHAR) total
             FROM cajas c WHERE c.sucursal_id = ? AND c.activa = 1 ORDER BY c.num_caja, c.id`,
            [fondo.sucursal_id],
        );
    }

    async bloquearEmpresa(em: EntityManager, empresa: string) {
        await em.query('SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE', [empresa]);
    }

    async cajaOrigen(em: EntityManager, slug: string, sucursal: string) {
        const [caja] = await em.query(
            `SELECT CAST(id AS CHAR) id, CAST(CAST(total AS DECIMAL(18,2)) AS CHAR) total
             FROM cajas WHERE slug = ? AND sucursal_id = ? AND activa = 1 FOR UPDATE`,
            [slug, sucursal],
        );
        if (!caja) throw new NotFoundException('No hay una caja general activa con ese identificador en la sucursal.');
        return caja;
    }

    async verificarCierre(em: EntityManager, cajaId: string, fecha: string) {
        const [cierre] = await em.query('SELECT id FROM cierre_cajas WHERE cajas_id = ? AND fecha = ? FOR UPDATE', [cajaId, fecha]);
        if (cierre) throw new ConflictException('La caja general ya tiene un cierre registrado para hoy.');
    }

    async historialGeneral(
        em: EntityManager, caja: string, importe: string, referencia: string, fecha: string, entrada: boolean,
    ) {
        // El cierre de Caja clasifica 6/4/1 como egreso y 3/6/0 como entrada de efectivo.
        await em.query(
            `INSERT INTO historial_cajas
                (cajas_id, forma_pago_id, referencia, tipo_documento, total, fecha, tipo, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [caja, entrada ? 3 : 6, referencia, entrada ? 6 : 4, importe, fecha, entrada ? 0 : 1],
        );
    }

    async registrar(usuario: string, slug: string, dto: FondearCajaChicaDto) {
        const empresa = await this.consulta.empresa(usuario);
        const monto = dineroACentavos(dto.importe);
        if (monto === 0n) throw new BadRequestException('El importe debe ser mayor que cero.');
        const importe = centavosADinero(monto);
        const fecha = fechaHonduras().fecha;
        const inicial = dto.tipo === 'ASIGNACION_INICIAL';
        const fechaCierre = dto.fecha_cierre ?? null;
        if (inicial !== Boolean(fechaCierre)) throw new BadRequestException('Indica la fecha de cierre solo para la asignación inicial.');
        if (fechaCierre) this.consulta.validarFechas({ desde: fecha, hasta: fechaCierre });

        return this.db.transaction('READ COMMITTED', async em => {
            await this.bloquearEmpresa(em, empresa);
            const fondo = await this.consulta.fondo(empresa, slug, em, true);
            const caja = await this.cajaOrigen(em, dto.caja_slug, fondo.sucursal_id);
            const cajaId = caja.id;
            const clave = 'CAJA_CHICA_FONDEO:' + dto.operacion.toLowerCase();
            const [previo] = await em.query(
                `SELECT CAST(m.caja_chica_id AS CHAR) fondo, CAST(m.caja_general_id AS CHAR) caja,
                        m.tipo, CAST(m.importe AS CHAR) importe,
                        DATE_FORMAT(m.fecha_cierre_programada, '%Y-%m-%d') fecha_cierre, p.correlativo
                 FROM tk2_ct_partidas p JOIN tk2_ct_movimientos_caja_chica m
                   ON m.partida_id = p.id AND m.empresa_id = p.empresa_id
                 WHERE p.empresa_id = ? AND p.clave_operacion = ?`, [empresa, clave],
            );
            if (previo) {
                if (previo.fondo !== fondo.id || previo.caja !== cajaId || previo.tipo !== dto.tipo ||
                    previo.importe !== importe || previo.fecha_cierre !== fechaCierre) {
                    throw new ConflictException('Esta clave de operación ya pertenece a otro fondeo.');
                }
                return { partida: previo.correlativo };
            }

            const saldoCaja = dineroACentavos(caja.total);
            const saldoFondo = dineroACentavos(fondo.total_actual ?? '0');
            if (monto > saldoCaja) throw new ConflictException('La caja general seleccionada no tiene saldo suficiente.');
            if (inicial) {
                if (saldoFondo !== 0n || (fondo.fecha_asignacion && !fondo.fecha_finalizacion)) {
                    throw new ConflictException('La asignación inicial requiere un fondo sin saldo y sin asignación abierta.');
                }
            } else {
                const asignacion = await this.consulta.asignacionActual(em, empresa, fondo.id);
                if (!fondo.fecha_asignacion || fondo.fecha_finalizacion || !asignacion?.fecha_cierre_programada ||
                    fecha >= asignacion.fecha_cierre_programada) {
                    throw new ConflictException('Solo puedes aumentar un fondo asignado en TK2 antes de su cierre programado.');
                }
            }
            const nuevoSaldo = saldoFondo + monto;
            if (nuevoSaldo > 9999999999n) throw new ConflictException('El nuevo saldo supera el límite de Caja Chica.');
            const sufijo = sufijoCuentaSucursal(fondo.sucursal_id);
            const codigos = [
                '1.1.01.002' + sufijo + '.C' + BigInt(fondo.id).toString(36).toUpperCase(),
                '1.1.01.001' + sufijo + '.C' + BigInt(cajaId).toString(36).toUpperCase(),
            ];
            const cuentas: Array<{ id: string; codigo: string }> = await em.query(
                `SELECT CAST(c.id AS CHAR) id, c.codigo FROM tk2_ct_cuentas c
                 JOIN tk2_ct_cuentas p ON p.id = c.padre_id AND p.empresa_id = c.empresa_id
                 WHERE c.empresa_id = ? AND c.codigo IN (?, ?) AND c.activa = 1 AND c.permite_movimiento = 1
                   AND c.clase = 'ACTIVO' AND c.naturaleza = 'DEUDORA'
                   AND p.codigo = SUBSTRING_INDEX(c.codigo, '.C', 1) AND p.activa = 1`, [empresa, ...codigos],
            );
            const [chica, general] = codigos.map(codigo => cuentas.find(cuenta => cuenta.codigo === codigo));
            if (!chica || !general) throw new ConflictException('Faltan las cuentas contables de las cajas seleccionadas.');

            const partida = await this.motor.registrarPartida({
                empresaId: empresa, usuarioId: usuario, sucursalId: fondo.sucursal_id, fecha,
                concepto: (inicial ? 'Asignación inicial de Caja Chica: ' : 'Aumento de Caja Chica: ') + fondo.nombre,
                modulo: 'CAJA_CHICA', tipoOperacion: dto.tipo, referencia: fondo.slug, claveOperacion: clave,
                movimientos: [{ cuentaId: chica.id, debe: importe }, { cuentaId: general.id, haber: importe }],
            }, em);
            await em.query('UPDATE cajas SET total = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                centavosADinero(saldoCaja - monto), cajaId,
            ]);
            if (inicial) {
                await em.query(
                    `UPDATE caja_chicas SET total_inicial = ?, total_actual = ?, fecha_asignacion = ?,
                        fecha_finalizacion = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [importe, centavosADinero(nuevoSaldo), fecha, fondo.id],
                );
            } else {
                await em.query('UPDATE caja_chicas SET total_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                    centavosADinero(nuevoSaldo), fondo.id,
                ]);
            }
            const anterior = inicial ? JSON.stringify({
                inicial: fondo.total_inicial, actual: fondo.total_actual,
                asignacion: fondo.fecha_asignacion, finalizacion: fondo.fecha_finalizacion,
            }) : null;
            await em.query(
                `INSERT INTO tk2_ct_movimientos_caja_chica
                    (empresa_id, caja_chica_id, caja_general_id, partida_id, tipo, importe, saldo_anterior,
                     saldo_posterior, fecha, fecha_cierre_programada, fondo_anterior, created_by)
                 SELECT ?, ?, ?, id, ?, ?, ?, ?, ?, ?, ?, ? FROM tk2_ct_partidas WHERE empresa_id = ? AND slug = ?`,
                [empresa, fondo.id, cajaId, dto.tipo, importe, centavosADinero(saldoFondo),
                    centavosADinero(nuevoSaldo), fecha, fechaCierre, anterior, usuario, empresa, partida.slug],
            );
            await this.historialGeneral(em, cajaId, importe, partida.correlativo, fecha, false);
            return { partida: partida.correlativo };
        });
    }

    async revertir(usuario: string, slug: string, id: string, motivo: string) {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('Movimiento inválido.');
        }
        const empresa = await this.consulta.empresa(usuario);
        const fecha = fechaHonduras().fecha;
        return this.db.transaction('READ COMMITTED', async em => {
            await this.bloquearEmpresa(em, empresa);
            const fondo = await this.consulta.fondo(empresa, slug, em, true);
            const [original] = await em.query(
                `SELECT m.tipo, cg.slug caja_slug, CAST(m.importe AS CHAR) importe,
                        CAST(m.saldo_anterior AS CHAR) saldo_anterior, CAST(m.saldo_posterior AS CHAR) saldo_posterior,
                        m.fondo_anterior,
                        p.slug partida, pr.correlativo reversion
                 FROM tk2_ct_movimientos_caja_chica m
                 JOIN cajas cg ON cg.id = m.caja_general_id
                 JOIN tk2_ct_partidas p ON p.id = m.partida_id AND p.empresa_id = m.empresa_id
                 LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
                 LEFT JOIN tk2_ct_partidas pr ON pr.id = r.partida_id AND pr.empresa_id = r.empresa_id
                 WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.id = ?
                   AND m.tipo IN ('ASIGNACION_INICIAL', 'AUMENTO')`, [empresa, fondo.id, id],
            );
            if (!original) throw new NotFoundException('Fondeo no encontrado.');
            if (original.reversion) return { partida: original.reversion };
            const caja = await this.cajaOrigen(em, original.caja_slug, fondo.sucursal_id);
            const cajaId = caja.id;
            if (fondo.fecha_finalizacion) {
                throw new ConflictException('Solo se puede revertir un fondeo mientras Caja Chica esté abierta.');
            }
            await this.verificarCierre(em, cajaId, fecha);
            const saldoActual = dineroACentavos(fondo.total_actual ?? '0');
            if (saldoActual !== dineroACentavos(original.saldo_posterior)) {
                throw new ConflictException('El saldo de Caja Chica cambió después del fondeo. No se puede revertir.');
            }
            const [posterior] = await em.query(
                `SELECT m.id FROM tk2_ct_movimientos_caja_chica m
                 LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
                 WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.id > ? AND r.id IS NULL AND m.tipo <> 'REVERSION'
                 LIMIT 1`, [empresa, fondo.id, id],
            );
            if (posterior) throw new ConflictException('Hay movimientos posteriores sin revertir en Caja Chica.');
            const saldoCaja = dineroACentavos(caja.total) + dineroACentavos(original.importe);
            if (saldoCaja > 9999999999n) throw new ConflictException('El saldo supera el límite de Caja General.');
            const partida = await this.motor.revertirPartida({
                empresaId: empresa, usuarioId: usuario, partidaSlug: original.partida, fecha, motivo: motivo.trim(),
            }, em);
            if (original.tipo === 'ASIGNACION_INICIAL') {
                const anterior = typeof original.fondo_anterior === 'string' ? JSON.parse(original.fondo_anterior) : original.fondo_anterior;
                if (!anterior) throw new ConflictException('La asignación no tiene datos para restaurar el fondo anterior.');
                await em.query(
                    `UPDATE caja_chicas SET total_inicial = ?, total_actual = ?, fecha_asignacion = ?,
                        fecha_finalizacion = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [anterior.inicial, anterior.actual, anterior.asignacion, anterior.finalizacion, fondo.id],
                );
            } else {
                await em.query('UPDATE caja_chicas SET total_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                    original.saldo_anterior, fondo.id,
                ]);
            }
            await em.query('UPDATE cajas SET total = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                centavosADinero(saldoCaja), cajaId,
            ]);
            await em.query(
                `INSERT INTO tk2_ct_movimientos_caja_chica
                    (empresa_id, caja_chica_id, caja_general_id, partida_id, movimiento_original_id, tipo,
                     importe, saldo_anterior, saldo_posterior, fecha, observacion, created_by)
                 SELECT ?, ?, ?, id, ?, 'REVERSION', ?, ?, ?, ?, ?, ? FROM tk2_ct_partidas WHERE empresa_id = ? AND slug = ?`,
                [empresa, fondo.id, cajaId, id, original.importe, centavosADinero(saldoActual),
                    original.saldo_anterior, fecha, motivo.trim(), usuario, empresa, partida.slug],
            );
            await this.historialGeneral(em, cajaId, original.importe, partida.correlativo, fecha, true);
            return { partida: partida.correlativo };
        });
    }

    async revertirGasto(usuario: string, slug: string, id: string, motivo: string, auditoria = false) {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('Movimiento inválido.');
        }
        const empresa = await this.consulta.empresa(usuario, auditoria ? 'auditoria' : 'contabilidad');
        const { fecha } = fechaHonduras();
        return this.db.transaction('READ COMMITTED', async em => {
            await this.bloquearEmpresa(em, empresa);
            const fondo = await this.consulta.fondo(empresa, slug, em, true);
            const [original] = await em.query(
                `SELECT CAST(g.id AS CHAR) gasto, g.estado, COALESCE(m.revisado_at, g.revisado_at) revisado_at, CAST(m.importe AS CHAR) importe,
                        DATE_FORMAT(m.fecha, '%Y-%m-%d') fecha, p.slug partida, pr.correlativo reversion
                 FROM tk2_ct_movimientos_caja_chica m
                 JOIN tk2_ct_gastos g ON g.id = m.gasto_id AND g.empresa_id = m.empresa_id
                    AND g.caja_chica_id = m.caja_chica_id AND g.partida_id = m.partida_id
                 JOIN tk2_ct_partidas p ON p.id = m.partida_id AND p.empresa_id = m.empresa_id
                 LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
                 LEFT JOIN tk2_ct_partidas pr ON pr.id = r.partida_id AND pr.empresa_id = r.empresa_id
                 WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.id = ? AND m.tipo = 'GASTO'`,
                [empresa, fondo.id, id],
            );
            if (!original) throw new NotFoundException('Gasto no encontrado en esta Caja Chica.');
            if (original.reversion) return { partida: original.reversion };
            if (original.estado !== 'REGISTRADO') throw new ConflictException('El gasto ya está revertido.');
            if (original.revisado_at) throw new ConflictException('El gasto ya fue revisado y no se puede revertir.');
            const asignacion = await this.consulta.asignacionActual(em, empresa, fondo.id);
            if (!fondo.fecha_asignacion || fondo.fecha_finalizacion || original.fecha < fondo.fecha_asignacion ||
                (asignacion && BigInt(asignacion.id) > BigInt(id))) {
                throw new ConflictException('El gasto debe pertenecer a la asignación abierta de Caja Chica.');
            }

            const saldo = dineroACentavos(fondo.total_actual ?? '0');
            const nuevoSaldo = saldo + dineroACentavos(original.importe);
            if (nuevoSaldo > 9999999999n) throw new ConflictException('El saldo supera el límite de Caja Chica.');
            const partida = await this.motor.revertirPartida({
                empresaId: empresa, usuarioId: usuario, partidaSlug: original.partida, fecha, motivo: motivo.trim(),
            }, em);
            await em.query("UPDATE tk2_ct_gastos SET estado = 'REVERTIDO' WHERE empresa_id = ? AND id = ?", [empresa, original.gasto]);
            await em.query('UPDATE caja_chicas SET total_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [centavosADinero(nuevoSaldo), fondo.id]);
            await em.query(
                `INSERT INTO tk2_ct_movimientos_caja_chica
                    (empresa_id, caja_chica_id, gasto_id, partida_id, movimiento_original_id, tipo,
                     importe, saldo_anterior, saldo_posterior, fecha, observacion, created_by)
                 SELECT ?, ?, ?, id, ?, 'REVERSION', ?, ?, ?, ?, ?, ?
                 FROM tk2_ct_partidas WHERE empresa_id = ? AND slug = ?`,
                [empresa, fondo.id, original.gasto, id, original.importe, centavosADinero(saldo),
                    centavosADinero(nuevoSaldo), fecha, motivo.trim(), usuario, empresa, partida.slug],
            );
            await em.query('UPDATE tk2_ct_movimientos_caja_chica SET revisado_at = NULL, revisado_user_at = NULL WHERE id = ?', [id]);
            if (auditoria) {
                await em.query(
                    'UPDATE tk2_ct_movimientos_caja_chica SET revisado_at = NOW(), revisado_user_at = ? WHERE id = ? OR (empresa_id = ? AND movimiento_original_id = ?)',
                    [usuario, id, empresa, id],
                );
                await em.query('UPDATE tk2_ct_gastos SET revisado_at = NOW(), revisado_por = ?, comentario_revision = ? WHERE id = ?',
                    [usuario, motivo.trim(), original.gasto]);
            }
            return { partida: partida.correlativo };
        });
    }
}
