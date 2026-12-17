import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { SpacesService } from '../spaces/spaces.service.js';
import { TkTicketsService } from './tk-tickets.service.js';

describe('Visibilidad y aviso de tickets', () => {
    it('incluye la cola sin asignar para administración sin conceder permisos de agente', async () => {
        const query = vi.fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ id: 17 }])
            .mockResolvedValueOnce([{ id: '784', estado: 'PENDIENTE' }]);
        const servicio = new TkTicketsService({ manager: { query }, query } as unknown as DataSource, {} as SpacesService);

        await expect(servicio.bandeja(17)).resolves.toEqual({
            tickets: [{ id: '784', estado: 'PENDIENTE' }], es_agente: false, ve_cola_soporte: true,
        });
        expect(query.mock.calls[2]?.[1]).toEqual([17, 17, 17, 17, 1]);
    });

    it('registra un aviso al creador al tomar y clasificar un ticket', async () => {
        const query = vi.fn(async (sql: string) => {
            if (sql.startsWith('SELECT id FROM users WHERE id=')) return [];
            if (sql.includes('FROM t_k_agentes_tickets')) return [{ user_id: 17, auditor_id: 19 }];
            if (sql.includes('FOR UPDATE')) return [{ assigned_to_user_id: null, estado: 'PENDIENTE', creador_id: '364', cod: 'TKT-PRUEBA' }];
            if (sql.includes('FROM t_k_task_')) return [{ id: 1 }];
            if (sql.includes('FROM users u')) return [{ id: '17', nombre: 'Ana López' }, { id: '364', nombre: 'Solicitante' }];
            if (sql.includes('FROM chat_conversaciones')) return [{ id: '42' }];
            return { insertId: '101' };
        });
        const db = { transaction: (fn: (manager: { query: typeof query }) => unknown) => fn({ query }) };
        const servicio = new TkTicketsService(db as unknown as DataSource, {} as SpacesService);

        await expect(servicio.tomar(17, '784', { categoria: '1', prioridad: '1', etiquetas: ['1'] })).resolves.toEqual({ ok: true });
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO chat_mensajes'),
            ['42', '17', expect.any(String), 'Ana López ha abierto tu ticket TKT-PRUEBA.']);
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO chat_confirmaciones'), ['101', '364']);
    });

    it('permite al administrador asignar con auditor y migra la captura al archivo de la tarea', async () => {
        const captura = Buffer.from('89504e470d0a1a0a','hex');
        const query = vi.fn(async (sql: string) => {
            if (sql.startsWith('SELECT id FROM users WHERE id=')) return [{ id: 17 }];
            if (sql.includes('FROM t_k_agentes_tickets')) return [];
            if (sql.includes('WHERE u.id IN') && sql.includes('SELECT u.id')) return [{ id: 21 }, { id: 19 }];
            if (sql.includes('FOR UPDATE')) return [{ assigned_to_user_id: null, estado: 'PENDIENTE', creador_id: '17', cod: 'TKT-PRUEBA', captura }];
            if (sql.includes('FROM t_k_task_')) return [{ id: 1 }];
            return { insertId: 101 };
        });
        const db = { transaction: (fn: (manager: { query: typeof query }) => unknown) => fn({ query }) };
        const send = vi.fn();
        const spaces = { getCliente: () => ({ send }), getBucket: () => 'pruebas' };
        const servicio = new TkTicketsService(db as unknown as DataSource, spaces as unknown as SpacesService);

        await servicio.tomar(17, '784', { categoria:'1', prioridad:'1', etiquetas:['1'], responsable_id:'21', auditor_id:'19' });
        expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE t_k_tasks SET assigned_to_user_id'),
            ['21','19','1','1',1,'784']);
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ ACL:'private', Body:captura }) }));
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO t_k_task_attachments'),
            ['784','17','Captura del ticket.png',expect.any(String),expect.stringContaining('tk/tickets/'),'png','image/png',captura.length,null]);
        expect(query).toHaveBeenCalledWith('UPDATE t_k_ticket_ingresos SET captura=NULL WHERE task_id=?', ['784']);
    });

    it('permite que el administrador de IT conserve los dos roles al tomar su ticket', async () => {
        const query = vi.fn(async (sql: string) => {
            if (sql.startsWith('SELECT id FROM users WHERE id=')) return [{ id: 2 }];
            if (sql.includes('FROM t_k_agentes_tickets')) return [];
            if (sql.includes('WHERE u.id IN')) return [{ id: 2 }];
            if (sql.includes('FOR UPDATE')) return [{ assigned_to_user_id: null, estado: 'PENDIENTE', creador_id: '2', cod: 'TKT-PRUEBA' }];
            if (sql.includes('FROM t_k_task_')) return [{ id: 1 }];
            return { insertId: 101 };
        });
        const db = { transaction: (fn: (manager: { query: typeof query }) => unknown) => fn({ query }) };
        const servicio = new TkTicketsService(db as unknown as DataSource, {} as SpacesService);
        await servicio.tomar(2, '784', { categoria: '1', prioridad: '1', etiquetas: ['1'] });
        expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE t_k_tasks SET assigned_to_user_id'),
            ['2', '2', '1', '1', 1, '784']);
        const participantes = query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO t_k_task_users'));
        expect(participantes).toHaveLength(1);
        expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO t_k_task_users'), ['784', '2', 1]);
    });
});
