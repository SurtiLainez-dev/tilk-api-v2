import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';
import { Tk2CtPeriodos } from '../../../database/entities/tk2-ct-periodos.entity.js';

type Periodo = Pick<Tk2CtPeriodos, 'slug' | 'mes' | 'nombre' | 'fecha_inicio' | 'fecha_fin' | 'estado'>;
type Ejercicio = { ejercicio: number; periodos: Periodo[] };

const MESES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

@Injectable()
export class EjerciciosService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly permisos: PermisosService,
    ) {}

    private async obtenerEmpresa(usuarioId: string, manager: EntityManager): Promise<string> {
        const [usuario] = await manager.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresaId FROM users WHERE id = ? AND estado = 1',
            [usuarioId],
        );
        if (!usuario?.empresaId || usuario.empresaId === '0') {
            throw new ForbiddenException('El usuario no tiene una empresa activa asignada.');
        }
        return usuario.empresaId;
    }

    async listar(usuarioId: string): Promise<Ejercicio[]> {
        await this.permisos.verificarAccesoModulo(usuarioId, 'contabilidad');
        const manager = this.dataSource.manager;
        const empresaId = await this.obtenerEmpresa(usuarioId, manager);
        const filas: Array<Periodo & { ejercicio: number }> = await manager.query(
            `SELECT ejercicio, slug, mes, nombre, estado,
                    DATE_FORMAT(fecha_inicio, '%Y-%m-%d') fecha_inicio,
                    DATE_FORMAT(fecha_fin, '%Y-%m-%d') fecha_fin
             FROM tk2_ct_periodos WHERE empresa_id = ?
             ORDER BY ejercicio DESC, mes`,
            [empresaId],
        );

        const ejercicios = new Map<number, Ejercicio>();
        for (const { ejercicio, ...periodo } of filas) {
            if (!ejercicios.has(ejercicio)) ejercicios.set(ejercicio, { ejercicio, periodos: [] });
            ejercicios.get(ejercicio)!.periodos.push(periodo);
        }
        return [...ejercicios.values()];
    }

    async crear(usuarioId: string, ejercicio: number): Promise<Ejercicio> {
        await this.permisos.verificarAccesoModulo(usuarioId, 'contabilidad');
        return this.dataSource.transaction(async (manager) => {
            const empresaId = await this.obtenerEmpresa(usuarioId, manager);
            const [empresa] = await manager.query(
                'SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE',
                [empresaId],
            );
            if (!empresa) throw new ForbiddenException('La empresa asignada no existe.');

            const existentes = await manager.query(
                `SELECT id FROM tk2_ct_periodos
                 WHERE empresa_id = ?
                   AND (ejercicio = ? OR (fecha_inicio <= ? AND fecha_fin >= ?))
                 LIMIT 1 FOR UPDATE`,
                [empresaId, ejercicio, `${ejercicio}-12-31`, `${ejercicio}-01-01`],
            );
            if (existentes.length) {
                throw new ConflictException('El ejercicio ya tiene períodos o sus fechas se superponen con otro período.');
            }

            const periodos = MESES.map((nombre, indice): Periodo => {
                const mes = indice + 1;
                const prefijo = `${ejercicio}-${String(mes).padStart(2, '0')}`;
                const ultimoDia = new Date(Date.UTC(ejercicio, mes, 0)).getUTCDate();
                return {
                    slug: randomUUID(),
                    mes,
                    nombre,
                    fecha_inicio: `${prefijo}-01`,
                    fecha_fin: `${prefijo}-${ultimoDia}`,
                    estado: 'ABIERTO',
                };
            });
            await manager.insert(Tk2CtPeriodos, periodos.map((periodo) => ({
                ...periodo,
                empresa_id: empresaId,
                ejercicio,
                created_by: usuarioId,
            })));
            return { ejercicio, periodos };
        });
    }
}
