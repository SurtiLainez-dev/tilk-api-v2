import type { EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';

export async function actualizarGestionAlPostear(
    manager: EntityManager,
    ventaId: string,
    usuarioId: string,
    reciboId: string,
) {
    const hoy = fechaHonduras().fecha;
    const [venta] = await manager.query<Array<{
        cliente_id: string;
        anterior: string | null;
        siguiente: string | null;
    }>>(`
        SELECT v.cliente_id, DATE_FORMAT(v.proxima_gestion, '%Y-%m-%d') AS anterior,
               CASE WHEN v.estado IN (1, 2) AND v.saldo_actual > 0 THEN (
                   SELECT DATE_FORMAT(DATE_ADD(MIN(pc.fecha_pago), INTERVAL 3 DAY), '%Y-%m-%d')
                   FROM pagos_contratos pc
                   WHERE pc.venta_id = v.id AND pc.estado IN (1, 2) AND pc.saldo_actual > 0
               ) END AS siguiente
        FROM ventas v WHERE v.id = ? FOR UPDATE
    `, [ventaId]);

    await manager.query(`
        UPDATE promesa_pagos
        SET estado = CASE WHEN proxima_gestion < ? THEN 'VENCIDA' ELSE 'PAGADA' END,
            fecha_pago = CASE WHEN proxima_gestion >= ? THEN ? ELSE fecha_pago END,
            recibo_id = CASE WHEN proxima_gestion >= ? THEN ? ELSE recibo_id END
        WHERE venta_id = ? AND estado = 'PENDIENTE'
    `, [hoy, hoy, hoy, hoy, reciboId, ventaId]);
    await manager.query('UPDATE ventas SET proxima_gestion = ? WHERE id = ?', [venta.siguiente, ventaId]);

    if (venta.siguiente) {
        await manager.query(`
            INSERT INTO promesa_pagos
                (venta_id, cliente_id, origen, usuario_id, recibo_id, fecha_anterior,
                 proxima_gestion, fecha_registro, estado, observacion_creador)
            VALUES (?, ?, 'SISTEMA', ?, ?, ?, ?, ?, 'REPROGRAMADA', 'Reprogramada al postear el pago.')
        `, [ventaId, venta.cliente_id, usuarioId, reciboId, venta.anterior, venta.siguiente, hoy]);
    }
}
