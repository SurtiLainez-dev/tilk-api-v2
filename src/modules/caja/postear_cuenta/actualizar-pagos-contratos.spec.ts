import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import { ActualizarPagosContratosService } from './actualizar-pagos-contratos.service.js';

function cuota(id: string, estado: number, mora: number, dias_mora: number, saldo_cap = 10) {
    return { id, estado, mora, dias_mora, saldo_cap, saldo_actual: mora + saldo_cap,
        total_abonado: 0, fecha_pago: '2026-11-01', dias_gracia: 0 };
}

describe('Historial de días de mora al postear', () => {
    it('conserva cuotas canceladas y al día, y solo amplía el atraso vigente', async () => {
        const service = new ActualizarPagosContratosService();
        vi.spyOn(service, 'calcularDiasMora').mockReturnValue(12);
        const query = vi.fn().mockResolvedValueOnce([
            cuota('1', 3, 0, 6, 0), cuota('2', 1, 0, 7),
            cuota('3', 2, 4, 9), cuota('4', 2, 5, 20),
        ]);
        const resultado = await service.actualizarDiasMoraVenta({ query } as unknown as EntityManager, '1');
        expect(resultado.map(fila => fila.dias_mora)).toEqual([6, 7, 12, 20]);
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.calls[1]?.[1]).toEqual([12, '3']);
    });

    it.each([
        { capital: 10, estado: 1 },
        { capital: 0, estado: 3 },
    ])('captura el atraso al liquidar la mora y pasar a estado $estado', async ({ capital, estado }) => {
        const service = new ActualizarPagosContratosService();
        vi.spyOn(service, 'calcularDiasMora').mockReturnValue(12);
        vi.spyOn(service, 'actualizarDiasMoraVenta').mockResolvedValue([]);
        const pago = cuota('1', 2, 5, 3, capital);
        const builder = { setLock: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(), getOne: vi.fn().mockResolvedValue(pago) };
        const save = vi.fn();
        const manager = { getRepository: () => ({ createQueryBuilder: () => builder, save }) };
        await service.aplicarAbonos(manager as unknown as EntityManager, '1', [{ pago_id: '1', tipo: 'MORA', monto: 5 }]);
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ estado, dias_mora: 12, mora: 0 }));
    });
});
