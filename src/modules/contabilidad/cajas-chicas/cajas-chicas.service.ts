import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';
import type { HistorialCajaChicaDto } from './cajas-chicas.controller.js';

const FONDO = `CAST(c.id AS CHAR) id, COALESCE(c.slug, CONCAT('caja-', c.id)) slug,
    c.nombre, c.descripcion, s.nombre sucursal, s.abreviatura, CAST(c.sucursal_id AS CHAR) sucursal_id,
    CAST(CAST(c.total_inicial AS DECIMAL(18,2)) AS CHAR) total_inicial,
    CAST(CAST(c.total_actual AS DECIMAL(18,2)) AS CHAR) total_actual,
    DATE_FORMAT(c.fecha_asignacion, '%Y-%m-%d') fecha_asignacion,
    DATE_FORMAT(c.fecha_finalizacion, '%Y-%m-%d') fecha_finalizacion`;

type Fondo = {
    id: string;
    slug: string;
    nombre: string;
    descripcion: string | null;
    sucursal: string;
    sucursal_id: string;
    abreviatura: string;
    total_inicial: string | null;
    total_actual: string | null;
    fecha_asignacion: string | null;
    fecha_finalizacion: string | null;
};

@Injectable()
export class CajasChicasConsultaService {
    constructor(private readonly dataSource: DataSource, private readonly permisos: PermisosService) {}

    async empresa(usuario: string, modulo: 'contabilidad' | 'auditoria' = 'contabilidad'): Promise<string> {
        await this.permisos.verificarAccesoModulo(usuario, modulo);
        const [fila] = await this.dataSource.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresa FROM users WHERE id = ? AND estado = 1', [usuario],
        );
        if (!fila?.empresa || fila.empresa === '0') {
            throw new ForbiddenException('El usuario no tiene una empresa activa asignada.');
        }
        return fila.empresa;
    }

    async fondo(empresa: string, slug: string, em: EntityManager = this.dataSource.manager, bloquear = false): Promise<Fondo> {
        const anterior = /^caja-([1-9]\d{0,19})$/.exec(slug);
        const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slug);
        if (!uuid && (!anterior || BigInt(anterior[1]) > 18446744073709551615n)) {
            throw new BadRequestException('Identificador de Caja Chica inválido.');
        }
        const [caja] = await em.query(
            `SELECT ${FONDO} FROM caja_chicas c
             JOIN sucursals s ON s.id = c.sucursal_id
             WHERE s.empresa_contable_tk2_id = ? AND
               (c.slug = ? OR (c.slug IS NULL AND c.id = ?)) ${bloquear ? 'FOR UPDATE' : ''}`,
            [empresa, slug, anterior?.[1] ?? null],
        );
        if (!caja) throw new NotFoundException('Caja Chica no encontrada en la empresa.');
        return caja;
    }

    async listar(usuario: string, modulo?: 'auditoria'): Promise<Fondo[]> {
        const empresa = await this.empresa(usuario, modulo);
        if (modulo === 'auditoria') {
            return this.dataSource.query(
                `SELECT ${FONDO}, DATE_FORMAT(a.fecha_cierre_programada, '%Y-%m-%d') fecha_cierre_programada
                 FROM caja_chicas c JOIN sucursals s ON s.id = c.sucursal_id
                 LEFT JOIN tk2_ct_movimientos_caja_chica a ON a.id = (
                     SELECT m.id FROM tk2_ct_movimientos_caja_chica m
                     LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
                     WHERE m.empresa_id = s.empresa_contable_tk2_id AND m.caja_chica_id = c.id
                       AND m.tipo = 'ASIGNACION_INICIAL' AND r.id IS NULL
                     ORDER BY m.id DESC LIMIT 1
                 )
                 WHERE s.empresa_contable_tk2_id = ?
                 ORDER BY CASE
                    WHEN COALESCE(c.total_inicial, 0) = 0 THEN 3
                    WHEN c.fecha_finalizacion IS NULL AND a.fecha_cierre_programada IS NOT NULL THEN 0
                    WHEN c.fecha_finalizacion IS NULL THEN 1
                    ELSE 2
                 END,
                 CASE WHEN c.fecha_finalizacion IS NULL THEN a.fecha_cierre_programada END,
                 s.nombre, c.nombre, c.id`, [empresa],
            );
        }
        return this.dataSource.query(
            `SELECT ${FONDO} FROM caja_chicas c JOIN sucursals s ON s.id = c.sucursal_id
             WHERE s.empresa_contable_tk2_id = ? ORDER BY s.nombre, c.nombre, c.id`, [empresa],
        );
    }

    async detalle(usuario: string, slug: string) {
        const empresa = await this.empresa(usuario);
        const fondo = await this.fondo(empresa, slug);
        const [resumen] = await this.dataSource.query(
            `SELECT
                CAST(COALESCE(SUM(CASE WHEN m.tipo = 'ASIGNACION_INICIAL' AND r.id IS NULL THEN m.importe END), 0) AS CHAR) asignacion_tk2,
                CAST(COALESCE(SUM(CASE WHEN m.tipo = 'AUMENTO' AND r.id IS NULL THEN m.importe END), 0) AS CHAR) aumentos_tk2,
                CAST(COALESCE(SUM(CASE WHEN m.tipo = 'GASTO' THEN m.importe
                    WHEN m.tipo = 'REVERSION' AND m.gasto_id IS NOT NULL THEN -m.importe END), 0) AS CHAR) gastado_neto_tk2
             FROM tk2_ct_movimientos_caja_chica m
             LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
             WHERE m.empresa_id = ? AND m.caja_chica_id = ?`, [empresa, fondo.id],
        );
        const asignacion = await this.asignacionActual(this.dataSource.manager, empresa, fondo.id);
        return { ...fondo, resumen, fecha_cierre_programada: asignacion?.fecha_cierre_programada ?? null };
    }

    async asignacionActual(em: EntityManager, empresa: string, fondoId: string) {
        const [fila] = await em.query(
            `SELECT CAST(m.id AS CHAR) id, DATE_FORMAT(m.fecha_cierre_programada, '%Y-%m-%d') fecha_cierre_programada
             FROM tk2_ct_movimientos_caja_chica m
             LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
             WHERE m.empresa_id = ? AND m.caja_chica_id = ? AND m.tipo = 'ASIGNACION_INICIAL' AND r.id IS NULL
             ORDER BY m.id DESC LIMIT 1`, [empresa, fondoId],
        );
        return fila;
    }

    validarFechas({ desde, hasta }: HistorialCajaChicaDto) {
        for (const valor of [desde, hasta]) {
            if (!valor) continue;
            const fecha = new Date(valor + 'T00:00:00Z');
            if (valor < '1000-01-01' || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor) {
                throw new BadRequestException('Fecha del historial inválida.');
            }
        }
        if (desde && hasta && desde > hasta) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final.');
    }

    async historial(usuario: string, slug: string, filtro: HistorialCajaChicaDto) {
        const empresa = await this.empresa(usuario);
        const fondo = await this.fondo(empresa, slug);
        this.validarFechas(filtro);
        const pagina = filtro.pagina ?? 1;
        const limite = 25;
        const { desde, hasta } = filtro;
        const fechas = [desde, hasta].filter(fecha => fecha !== undefined);

        const filas = await this.dataSource.query(
            `SELECT CAST(m.id AS CHAR) id, m.tipo, DATE_FORMAT(m.fecha, '%Y-%m-%d') fecha,
                    TIME_FORMAT(m.created_at, '%H:%i:%s') hora, m.observacion,
                    CAST(m.importe AS CHAR) importe, CAST(m.saldo_anterior AS CHAR) saldo_anterior,
                    CAST(m.saldo_posterior AS CHAR) saldo_posterior,
                    CASE WHEN m.saldo_posterior < m.saldo_anterior THEN 1 ELSE 0 END sentido,
                    p.correlativo partida, p.slug partida_slug, pr.nombre proveedor, g.detalle detalle_gasto, tg.nombre tipo_gasto,
                    cg.codigo codigo_caja_general, cg.slug slug_caja_general,
                    (NULLIF(g.comprobante, '') IS NOT NULL) tiene_comprobante,
                    CAST(g.id AS CHAR) gasto_id, CAST(g.recibo_pago_id AS CHAR) recibo_id,
                    DATE_FORMAT(g.revisado_at, '%Y-%m-%d %H:%i:%s') revisado_at,
                    u.usuario revisado_por, g.comentario_revision, g.estado estado_gasto, p0.correlativo partida_original,
                    DATE_FORMAT(m.fecha_cierre_programada, '%Y-%m-%d') fecha_cierre_programada,
                    (r.id IS NULL AND (m.tipo IN ('ASIGNACION_INICIAL', 'AUMENTO') OR (m.tipo = 'GASTO' AND g.estado = 'REGISTRADO'
                        AND m.revisado_at IS NULL AND g.revisado_at IS NULL))) reversible
             FROM tk2_ct_movimientos_caja_chica m
             JOIN tk2_ct_partidas p ON p.id = m.partida_id AND p.empresa_id = m.empresa_id
             LEFT JOIN tk2_ct_partidas p0 ON p0.id = p.partida_original_id AND p0.empresa_id = p.empresa_id
             LEFT JOIN tk2_ct_movimientos_caja_chica r ON r.empresa_id = m.empresa_id AND r.movimiento_original_id = m.id
             LEFT JOIN tk2_ct_gastos g ON g.id = m.gasto_id AND g.empresa_id = m.empresa_id AND g.caja_chica_id = m.caja_chica_id
             LEFT JOIN tk2_ct_tipos_gastos tg ON tg.id = g.tipo_gasto_id AND tg.empresa_id = g.empresa_id
             LEFT JOIN proveedors pr ON pr.id = g.proveedor_id
             LEFT JOIN cajas cg ON cg.id = m.caja_general_id
             LEFT JOIN users u ON u.id = g.revisado_por
             WHERE m.empresa_id = ? AND m.caja_chica_id = ?
             ${desde ? 'AND m.fecha >= ?' : ''} ${hasta ? 'AND m.fecha <= ?' : ''}
             ORDER BY m.fecha DESC, m.id DESC LIMIT ? OFFSET ?`,
            [empresa, fondo.id, ...fechas, limite + 1, (pagina - 1) * limite],
        );
        return { items: filas.slice(0, limite), pagina, hay_mas: filas.length > limite };
    }
}


