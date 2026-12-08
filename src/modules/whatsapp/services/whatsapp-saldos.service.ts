import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';

const CUENTAS_POR_PAGINA = 40;
const CUENTAS_PENDIENTES = 'cliente_id = ? AND estado IN (1, 2) AND saldo_actual > 0';

@Injectable()
export class WhatsappSaldosService {
    async clienteVerificado(manager: EntityManager, identidad: string, remitente: string): Promise<string | null> {
        const documento = identidad.replace(/[ -]/g, '');
        if (!/^\d{13}$/.test(documento)) return null;

        const filas = await manager.query<Array<{ cliente_id: string; tel: string; cod_pais: string }>>(`
            SELECT c.id AS cliente_id, t.tel, t.cod_pais
            FROM clientes c
            JOIN telefonos_clientes t ON t.cliente_id = c.id
            WHERE c.identidad IN (?, CONCAT(SUBSTRING(?,1,4), '-', SUBSTRING(?,5,4), '-', SUBSTRING(?,9)))
        `, [documento, documento, documento, documento]);
        const clientes = new Set(filas.filter(fila => {
            const tel = fila.tel.trim();
            const digitos = tel.replace(/\D/g, '');
            const pais = fila.cod_pais?.replace(/\D/g, '') ?? '';
            if (tel.startsWith('+')) return digitos === remitente;
            if (tel.startsWith('00')) return digitos.slice(2) === remitente;
            return Boolean(pais) && pais + digitos === remitente;
        }).map(fila => String(fila.cliente_id)));
        return clientes.size === 1 ? [...clientes][0] : null;
    }

    async listarPendientes(manager: EntityManager, clienteId: string, pagina: number) {
        const filas = await manager.query<Array<{ cod: string; fecha: string | null }>>(`
            SELECT cod, DATE_FORMAT(created_at, '%d/%m/%Y') AS fecha
            FROM ventas
            WHERE ${CUENTAS_PENDIENTES}
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?
        `, [clienteId, CUENTAS_POR_PAGINA + 1, (pagina - 1) * CUENTAS_POR_PAGINA]);
        if (!filas.length) return null;

        const cuentas = filas.slice(0, CUENTAS_POR_PAGINA)
            .map(({ cod, fecha }) => `• *${cod}* — ${fecha ?? 'Fecha no disponible'}`);
        return [
            '*Cuentas pendientes — número y fecha de creación*',
            ...cuentas,
            '',
            'Escribe el número completo de la cuenta que deseas consultar.',
            ...(filas.length > CUENTAS_POR_PAGINA ? [`Escribe *lista ${pagina + 1}* para ver más cuentas.`] : []),
            ...(pagina > 1 ? [`Escribe *lista ${pagina - 1}* para regresar a la página anterior.`] : []),
            '0. Cancelar',
        ].join('\n');
    }

    async consultar(manager: EntityManager, clienteId: string, cuenta: string) {
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/i.test(cuenta)) return null;
        const [venta] = await manager.query<Array<{ id: string; cod: string; saldo_actual: number }>>(`
            SELECT id, cod, saldo_actual FROM ventas
            WHERE ${CUENTAS_PENDIENTES} AND cod = ?
            LIMIT 1
        `, [clienteId, cuenta]);
        if (!venta) return null;

        const hoy = fechaHonduras().fecha;
        const [mora] = await manager.query<Array<{ importe: number; dias: number; cuotas: number }>>(`
            SELECT COALESCE(SUM(COALESCE(mora, 0)), 0) AS importe,
                   COALESCE(GREATEST(DATEDIFF(?, MIN(fecha_pago)), 0), 0) AS dias,
                   COUNT(*) AS cuotas
            FROM pagos_contratos
            WHERE venta_id = ? AND saldo_actual > 0
              AND (estado = 2 OR (estado = 1 AND fecha_pago < ?))
        `, [hoy, venta.id, hoy]);
        const [pago] = await manager.query<Array<{ fecha: string; saldo: number }>>(`
            SELECT DATE_FORMAT(fecha_pago, '%d/%m/%Y') AS fecha, saldo_actual AS saldo
            FROM pagos_contratos
            WHERE venta_id = ? AND estado IN (1, 2) AND saldo_actual > 0
            ORDER BY fecha_pago ASC, id ASC LIMIT 1
        `, [venta.id]);

        const dinero = new Intl.NumberFormat('es-HN', { style: 'currency', currency: 'HNL' });
        const enMora = Number(mora.cuotas) > 0;
        const dias = Number(mora.dias);
        return [
            `*Cuenta ${venta.cod}*`,
            `Saldo actual: ${dinero.format(Number(venta.saldo_actual))}`,
            `Mora: ${dinero.format(Number(mora.importe))}`,
            pago ? `Saldo de la próxima cuota pendiente: ${dinero.format(Number(pago.saldo))}` : 'Próxima cuota: sin pagos pendientes.',
            ...(pago ? [`Fecha de la cuota: ${pago.fecha}`] : []),
            `Estado: ${enMora ? 'En mora' : 'Al día'}`,
            `Días en mora: ${dias}`,
        ].join('\n');
    }
}
