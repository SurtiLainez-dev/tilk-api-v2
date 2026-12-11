import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';

const CUENTAS_POR_PAGINA = 40;
const CUENTAS_PENDIENTES = 'cliente_id = ? AND estado IN (1, 2) AND saldo_actual > 0';
const dinero = new Intl.NumberFormat('es-HN', { style: 'currency', currency: 'HNL' });

@Injectable()
export class WhatsappSaldosService {
    private async buscarDocumento(manager: EntityManager, entrada: string) {
        const documento = entrada.replace(/[ -]/g, '');
        if (!/^\d{13,14}$/.test(documento)) return [];

        const conGuiones = [documento.slice(0, 4), documento.slice(4, 8), documento.slice(8)].join('-');
        const buscar = (campo: 'identidad' | 'rtn') => manager.query<Array<{
            cliente_id: string; tel: string | null; cod_pais: string | null;
        }>>(`
            SELECT c.id AS cliente_id, t.tel, t.cod_pais
            FROM clientes c
            LEFT JOIN telefonos_clientes t ON t.cliente_id = c.id
            WHERE c.${campo} IN (?, ?)
        `, [documento, conGuiones]);
        let filas = await buscar('identidad');
        if (!filas.length && documento.length === 14) filas = await buscar('rtn');
        return filas;
    }

    async clienteParaComprobante(manager: EntityManager, documento: string) {
        const filas = await this.buscarDocumento(manager, documento);
        const clientes = new Set(filas.map(fila => String(fila.cliente_id)));
        return clientes.size === 1 ? [...clientes][0] : null;
    }

    async clienteVerificado(manager: EntityManager, entrada: string, remitente: string): Promise<string | null> {
        const filas = await this.buscarDocumento(manager, entrada);
        const clientes = new Set(filas.filter(fila => {
            const tel = fila.tel?.trim() ?? '';
            const digitos = tel.replace(/\D/g, '');
            const pais = fila.cod_pais?.replace(/\D/g, '').replace(/^00/, '') ?? '';
            if (!digitos) return false;
            if (tel.startsWith('+')) return digitos === remitente;
            if (digitos.startsWith('00')) return digitos.slice(2) === remitente;
            if ((!pais || pais === '504') && /^504\d{8}$/.test(digitos)) return digitos === remitente;
            if (!pais && /^\d{8}$/.test(digitos)) return '504' + digitos === remitente;
            return Boolean(pais) && pais + digitos === remitente;
        }).map(fila => String(fila.cliente_id)));
        return clientes.size === 1 ? [...clientes][0] : null;
    }

    async listarPendientes(manager: EntityManager, clienteId: string, pagina: number) {
        const filas = await manager.query<Array<{ cod: string; fecha: string | null; saldo_actual: number }>>(`
            SELECT cod, DATE_FORMAT(created_at, '%d/%m/%Y') AS fecha, saldo_actual
            FROM ventas
            WHERE ${CUENTAS_PENDIENTES}
            ORDER BY created_at DESC, id DESC
            LIMIT ? OFFSET ?
        `, [clienteId, CUENTAS_POR_PAGINA + 1, (pagina - 1) * CUENTAS_POR_PAGINA]);
        if (!filas.length) return null;

        const cuentas = filas.slice(0, CUENTAS_POR_PAGINA)
            .map(({ cod, fecha, saldo_actual }) =>
                `• *${cod}* — ${dinero.format(Number(saldo_actual))}${fecha ? ` · ${fecha}` : ''}`);
        return [
            '*Cuentas pendientes — número y saldo actual*',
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
        const [venta] = await manager.query<Array<{
            id: string; cod: string; saldo_actual: number; proxima_gestion: string | null;
        }>>(`
            SELECT id, cod, saldo_actual, DATE_FORMAT(proxima_gestion, '%d/%m/%Y') AS proxima_gestion
            FROM ventas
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

        const enMora = Number(mora.cuotas) > 0;
        const dias = Number(mora.dias);
        const mensaje = [
            `*Cuenta ${venta.cod}*`,
            `Saldo actual: ${dinero.format(Number(venta.saldo_actual))}`,
            `Mora: ${dinero.format(Number(mora.importe))}`,
            pago ? `Saldo de la próxima cuota pendiente: ${dinero.format(Number(pago.saldo))}` : 'Próxima cuota: sin pagos pendientes.',
            ...(pago ? [`Fecha de la cuota: ${pago.fecha}`] : []),
            `Estado: ${enMora ? 'En mora' : 'Al día'}`,
            `Días en mora: ${dias}`,
            `Próxima gestión: ${venta.proxima_gestion ?? 'Sin fecha programada'}`,
        ].join('\n');
        return { ventaId: String(venta.id), mensaje };
    }

    async programarPromesa(manager: EntityManager, clienteId: string, ventaId: string, dias: number) {
        if (!Number.isInteger(dias) || dias < 1 || dias > 5) throw new RangeError('Días fuera de rango.');
        const hoy = fechaHonduras().fecha;
        const inicioMes = hoy.slice(0, 7) + '-01';

        // Serializa el límite mensual aun cuando el titular use distintos números o cuentas.
        const clientes = await manager.query('SELECT id FROM clientes WHERE id = ? FOR UPDATE', [clienteId]);
        if (!clientes.length) return { estado: 'SIN_CUENTA' } as const;
        const [venta] = await manager.query<Array<{ anterior: string | null; siguiente: string }>>(`
            SELECT DATE_FORMAT(proxima_gestion, '%Y-%m-%d') AS anterior,
                   DATE_FORMAT(DATE_ADD(GREATEST(COALESCE(proxima_gestion, ?), ?), INTERVAL ? DAY), '%Y-%m-%d') AS siguiente
            FROM ventas WHERE ${CUENTAS_PENDIENTES} AND id = ? FOR UPDATE
        `, [hoy, hoy, dias, clienteId, ventaId]);
        if (!venta) return { estado: 'SIN_CUENTA' } as const;

        const promesas = await manager.query(`
            SELECT id FROM promesa_pagos
            WHERE cliente_id = ? AND origen = 'WHATSAPP'
              AND fecha_registro >= ? AND fecha_registro < DATE_ADD(?, INTERVAL 1 MONTH)
            LIMIT 2 FOR UPDATE
        `, [clienteId, inicioMes, inicioMes]);
        if (promesas.length >= 2) return { estado: 'LIMITE' } as const;

        await manager.query(`
            UPDATE promesa_pagos SET estado = 'VENCIDA'
            WHERE venta_id = ? AND estado = 'PENDIENTE' AND proxima_gestion < ?
        `, [ventaId, hoy]);
        await manager.query(`
            INSERT INTO promesa_pagos
                (venta_id, cliente_id, origen, fecha_anterior, proxima_gestion, fecha_registro, observacion_creador)
            VALUES (?, ?, 'WHATSAPP', ?, ?, ?, ?)
        `, [ventaId, clienteId, venta.anterior, venta.siguiente, hoy, `Plazo solicitado: ${dias} día(s).`]);
        await manager.query('UPDATE ventas SET proxima_gestion = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [venta.siguiente, ventaId]);
        return { estado: 'PROGRAMADA', fecha: venta.siguiente.split('-').reverse().join('/') } as const;
    }
}
