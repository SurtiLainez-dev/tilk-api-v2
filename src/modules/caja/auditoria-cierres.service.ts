import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { SpacesService } from '../spaces/spaces.service.js';
import { RevisarMovimientosDto } from './auditoria-cierres.dto.js';
import { CajaHistorialCierresService } from './caja-historial-cierres.service.js';

const fechaCorteAuditoria = '2026-11-24';

const columnasCierre = `
    CAST(cc.id AS CHAR) AS id, CAST(cc.cajas_id AS CHAR) AS caja_id,
    DATE_FORMAT(cc.fecha, '%Y-%m-%d') AS fecha,
    cc.total, cc.ingreso, cc.egreso, cc.efectivo, cc.efectivo_declarado,
    cc.descuadre, cc.total_acumulado_h, cc.total_acumulado, cc.revisado,
    cc.observacion, cc.comentario_revision, cc.created_at, cc.updated_at,
    cc.resumen, cc.resumen_fp, cc.file, c.codigo AS caja_codigo,
    c.num_caja, COALESCE(su.nombre, sc.nombre) AS sucursal, u.usuario
`;
const tablasCierre = `
    FROM cierre_cajas cc
    INNER JOIN cajas c ON c.id = cc.cajas_id
    LEFT JOIN users u ON u.id = cc.user_id
    LEFT JOIN colaboradors col ON col.id = u.colaborador_id
    LEFT JOIN sucursals su ON su.id = col.sucursal_id
    LEFT JOIN sucursals sc ON sc.id = c.sucursal_id
`;

type Cierre = { id: string; caja_id: string; fecha: string; revisado: number | null; file: string | null };
type Revision = { cierre_id: string; referencia: string; auditor_id: string; fecha: string };

@Injectable()
export class AuditoriaCierresService {
    constructor(
        private readonly db: DataSource,
        private readonly spaces: SpacesService,
        private readonly historial: CajaHistorialCierresService,
    ) {}

    async listar() {
        return this.listarCierres(
            'cc.fecha > ? AND COALESCE(cc.revisado, 0) <> 1', fechaCorteAuditoria,
        );
    }

    async listarRevisados(fecha: string) {
        if (typeof fecha !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(fecha)) {
            throw new BadRequestException('Indica una fecha válida.');
        }
        const dia = new Date(fecha + 'T00:00:00Z');
        if (!Number.isFinite(dia.getTime()) || dia.toISOString().slice(0, 10) !== fecha) {
            throw new BadRequestException('Indica una fecha válida.');
        }
        return this.listarCierres('cc.fecha = ? AND cc.revisado = 1', fecha);
    }

    private async listarCierres(filtro: string, fecha: string) {
        const registros = await this.db.query(`
            SELECT CAST(cc.id AS CHAR) AS id, DATE_FORMAT(cc.fecha, '%Y-%m-%d') AS fecha,
                   c.codigo AS caja_codigo, c.num_caja, COALESCE(su.nombre, sc.nombre) AS sucursal,
                   u.usuario, cc.total, cc.ingreso, cc.egreso, cc.total_acumulado_h, cc.total_acumulado
            ${tablasCierre}
            WHERE ${filtro}
            ORDER BY cc.fecha DESC, cc.id DESC
        `, [fecha]);
        return registros.map((cierre: { total_acumulado: number | string | null }) => ({
            ...cierre, liquidado: Number(cierre.total_acumulado) === 0,
        }));
    }

    private async obtenerCierre(manager: EntityManager, id: string, bloquear = false) {
        const [cierre] = await manager.query(bloquear ? `
            SELECT CAST(id AS CHAR) AS id, CAST(cajas_id AS CHAR) AS caja_id,
                   DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, revisado, file
            FROM cierre_cajas WHERE id = ? AND fecha > ? FOR UPDATE
        ` : `
            SELECT ${columnasCierre} ${tablasCierre} WHERE cc.id = ? AND (cc.fecha > ? OR cc.revisado = 1)
        `, [id, fechaCorteAuditoria]);
        if (!cierre) throw new NotFoundException('No se encontró el cierre.');
        if (bloquear && Number(cierre.revisado) === 1) {
            throw new ConflictException('Este cierre ya fue revisado.');
        }
        if (bloquear) {
            const [duplicado] = await manager.query(
                'SELECT id FROM cierre_cajas WHERE cajas_id = ? AND fecha = ? AND id <> ? LIMIT 1',
                [cierre.caja_id, cierre.fecha, id],
            );
            if (duplicado) throw new ConflictException('Hay más de un cierre para esta caja y fecha.');
        }
        return cierre;
    }

    private async movimientos(manager: EntityManager, cierre: Cierre) {
        const registros: any[] = await manager.query(`
            SELECT CAST(hc.id AS CHAR) AS id, DATE_FORMAT(hc.fecha, '%Y-%m-%d') AS fecha,
                hc.tipo, hc.tipo_documento, hc.total, hc.referencia, hc.historial, hc.created_at,
                hc.revision_auditoria, fp.nombre AS forma_pago,
                r.codigo AS recibo_codigo, r.referencia AS recibo_referencia,
                fv.contador AS factura_contador, fv.file AS factura_file,
                COALESCE(fv.total, r.total) AS total_documento, r.saldo_actual_venta, r.saldo_nuevo,
                r.total_capital, r.total_interes, r.total_mora,
                v.tipo_venta, TRIM(CONCAT_WS(' ', cl.nombres, cl.apellidos)) AS cliente,
                COALESCE(ur.usuario, uf.usuario) AS usuario_documento
            FROM historial_cajas hc
            LEFT JOIN forma_pagos fp ON fp.id = hc.forma_pago_id
            LEFT JOIN recibos r ON r.id = hc.recibo_id
            LEFT JOIN factura_ventas fv ON fv.id = hc.factura_id
            LEFT JOIN ventas v ON v.id = COALESCE(fv.venta_id, r.venta_id)
            LEFT JOIN clientes cl ON cl.id = v.cliente_id
            LEFT JOIN users ur ON ur.id = r.user_id
            LEFT JOIN users uf ON uf.id = fv.user_id
            WHERE hc.cajas_id = ? AND (
                hc.fecha = ? OR (hc.fecha > ? AND hc.tipo_documento = 4 AND hc.tipo = 1
                    AND hc.total = 0 AND hc.referencia LIKE ?)
            )
            ORDER BY hc.fecha, hc.id
        `, [cierre.caja_id, cierre.fecha, cierre.fecha, `% | Cierre: ${cierre.fecha} | %`]);
        return registros.flatMap((registro: any) => {
            const egreso = Number(registro.tipo) === 1;
            const deposito = egreso && Number(registro.tipo_documento) === 4
                ? this.historial.normalizarEgreso(registro) : null;
            if ((deposito?.fecha_cierre ?? registro.fecha) !== cierre.fecha) return [];
            const revision: Revision | null = typeof registro.revision_auditoria === 'string'
                ? JSON.parse(registro.revision_auditoria) : registro.revision_auditoria;
            const archivo = egreso && registro.historial ? String(registro.historial).trim() : '';
            const facturaArchivo = String(registro.factura_file ?? '').trim();
            const referencia = deposito?.referencia || registro.referencia || registro.recibo_referencia || '';
            return [{
                id: String(registro.id),
                fecha: registro.fecha,
                tipo_documento: Number(registro.tipo_documento),
                egreso,
                obligatorio: egreso || Number(registro.tipo_documento) === 1,
                deposito_historico: deposito?.tipo === 'DEPOSITO_HISTORICO',
                monto: deposito?.monto ?? registro.total,
                forma_pago: registro.forma_pago,
                referencia,
                observacion: deposito?.observacion ?? null,
                recibo: registro.recibo_codigo,
                factura: registro.factura_contador,
                total_documento: registro.total_documento,
                saldo_anterior: registro.saldo_actual_venta,
                saldo_nuevo: registro.saldo_nuevo,
                capital: registro.total_capital,
                interes: registro.total_interes,
                mora: registro.total_mora,
                cliente: registro.cliente || null,
                usuario: registro.usuario_documento,
                tipo_venta: registro.tipo_venta == null ? null : Number(registro.tipo_venta) === 1 ? 'Contado' : 'Crédito',
                referencia_revision: revision?.cierre_id === cierre.id ? revision.referencia : null,
                archivo,
                facturaArchivo,
            }];
        });
    }

    async detalle(id: string) {
        return this.db.transaction('REPEATABLE READ', async manager => {
            const cierre = await this.obtenerCierre(manager, id);
            const comentarios = await manager.query(`
                SELECT co.id, co.comentario, co.revision, co.visible, co.falta_grave,
                       co.created_at, u.usuario
                FROM comentario_cierres co
                LEFT JOIN users u ON u.id = co.user_id
                WHERE co.cierre_caja_id = ?
                ORDER BY co.created_at DESC, co.id DESC
            `, [id]);
            const movimientos = (await this.movimientos(manager, cierre)).map(({ archivo, facturaArchivo, ...movimiento }) => ({
                ...movimiento, tiene_archivo: Boolean(archivo), tiene_factura_archivo: Boolean(facturaArchivo),
            }));
            const { file, ...datos } = cierre;
            return { ...datos, tiene_documento: Boolean(file?.trim()), liquidado: Number(cierre.total_acumulado) === 0, comentarios, movimientos };
        });
    }

    async documento(id: string, movimientoId?: string, factura = false) {
        const cierre = await this.obtenerCierre(this.db.manager, id);
        let archivo = cierre.file;
        if (movimientoId) {
            const movimiento = (await this.movimientos(this.db.manager, cierre)).find(item => item.id === movimientoId);
            archivo = factura ? movimiento?.facturaArchivo : movimiento?.archivo;
        }
        if (!archivo?.trim()) throw new NotFoundException('No hay un archivo para este registro.');
        return { url: await this.spaces.generarUrlFirmada(archivo.trim(), 300) };
    }

    private async insertarComentario(manager: EntityManager, id: string, auditor: string, texto: string, revision: boolean) {
        await manager.query(`
            INSERT INTO comentario_cierres (cierre_caja_id, comentario, visible, falta_grave, revision, user_id, created_at, updated_at)
            VALUES (?, ?, 1, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [id, texto, Number(revision), auditor]);
    }

    async comentar(id: string, auditor: string, texto: string) {
        return this.db.transaction(async manager => {
            await this.obtenerCierre(manager, id, true);
            await this.insertarComentario(manager, id, auditor, texto, false);
            return { success: true };
        });
    }

    async revisar(id: string, auditor: string, dto: RevisarMovimientosDto) {
        return this.db.transaction(async manager => {
            const cierre = await this.obtenerCierre(manager, id, true);
            const movimientos = new Map((await this.movimientos(manager, cierre)).map(item => [item.id, item]));
            const ids = new Set(dto.movimientos.map(item => item.id));
            if (ids.size !== dto.movimientos.length || [...ids].some(id => !movimientos.has(id))) {
                throw new BadRequestException('La selección contiene movimientos duplicados o ajenos al cierre.');
            }
            for (const item of dto.movimientos) {
                const movimiento = movimientos.get(item.id)!;
                if (movimiento.referencia_revision) continue;
                const numero = movimiento.factura ? `Factura ${movimiento.factura}`
                    : movimiento.recibo ? `Recibo ${movimiento.recibo}` : '';
                const referencia = numero && !item.referencia.includes(numero)
                    ? `${numero} · ${item.referencia}` : item.referencia;
                const revision: Revision = { cierre_id: id, referencia, auditor_id: auditor, fecha: new Date().toISOString() };
                await manager.query('UPDATE historial_cajas SET revision_auditoria = ? WHERE id = ?', [JSON.stringify(revision), item.id]);
                const prefijo = `Movimiento #${item.id} revisado. `;
                await this.insertarComentario(manager, id, auditor, prefijo + Array.from(referencia).slice(0, 255 - prefijo.length).join(''), true);
            }
            return { success: true };
        });
    }

    async finalizar(id: string, auditor: string, texto: string) {
        return this.db.transaction(async manager => {
            const cierre = await this.obtenerCierre(manager, id, true);
            if ((await this.movimientos(manager, cierre)).some(item => item.obligatorio && !item.referencia_revision)) {
                throw new ConflictException('Guarda la revisión de los egresos y las facturas antes de finalizar.');
            }
            await this.insertarComentario(manager, id, auditor, texto, true);
            await manager.query(`
                UPDATE cierre_cajas SET revisado = 1, comentario_revision = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
            `, [texto, id]);
            return { success: true };
        });
    }
}
