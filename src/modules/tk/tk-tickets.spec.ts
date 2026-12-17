import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { TkTicketsService } from './tk-tickets.service.js';

describe('Visibilidad y aviso de tickets', () => {
    it('incluye la cola sin asignar para administración sin conceder permisos de agente', async () => {
        const query = vi.fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ id: 17 }])
            .mockResolvedValueOnce([{ id: '784', estado: 'PENDIENTE' }]);
        const servicio = new TkTicketsService({ manager: { query }, query } as unknown as DataSource);

        await expect(servicio.bandeja(17)).resolves.toEqual({
            tickets: [{ id: '784', estado: 'PENDIENTE' }], es_agente: false, ve_cola_soporte: true,
        });
        expect(query.mock.calls[2]?.[1]).toEqual([17, 17, 17, 17, 1]);
    });

    it('registra un aviso al creador al tomar y clasificar un ticket', async () => {
        const query = vi.fn(async (sql: string) => {
            if (sql.includes('FROM t_k_agentes_tickets')) return [{ user_id: 17, auditor_id: 19 }];
            if (sql.includes('FOR UPDATE')) return [{ assigned_to_user_id: null, estado: 'PENDIENTE', creador_id: '364', cod: 'TKT-PRUEBA' }];
            if (sql.includes('FROM t_k_task_')) return [{ id: 1 }];
            if (sql.includes('FROM users u')) return [{ id: '17', nombre: 'Ana López' }, { id: '364', nombre: 'Solicitante' }];
            if (sql.includes('FROM chat_conversaciones')) return [{ id: '42' }];
            return { insertId: '101' };
        });
        const db = { transaction: (fn: (manager: { query: typeof query }) => unknown) => fn({ query }) };
        const servicio = new TkTicketsService(db as unknown as DataSource);

        await expect(servicio.tomar(17, '784', { categoria: '1', prioridad: '1', etiquetas: ['1'] })).resolves.toEqual({ ok: true });
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO chat_mensajes'),
            ['42', '17', expect.any(String), 'Ana López ha abierto tu ticket TKT-PRUEBA.']);
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO chat_confirmaciones'), ['101', '364']);
    });
});
