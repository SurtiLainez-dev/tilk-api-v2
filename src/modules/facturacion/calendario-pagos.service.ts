import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';

const importes = [
    'pago_inicial', 'total_pago', 'saldo_actual', 'saldo_cap', 'capital', 'interes',
] as const;

type Pago = Record<(typeof importes)[number], number | null> & {
    id: string;
    fecha: string;
    detalle: string;
    estado: number;
    total_abonado: number;
    mora: number;
    is_mora: number;
    dias_mora: number | null;
    dias_gracia: number | null;
    is_cobro_mora: number;
    inicio_mora: string | null;
    proceso_pago_online: number | null;
    saldo_antes: number | null;
    saldo_despues: number | null;
    saldo_capital: number | null;
    saldo_intereses: number | null;
};

@Injectable()
export class CalendarioPagosService {
    constructor(private readonly db: DataSource) {}

    async consultar(usuario: number, slug: string) {
        await this.facturador(this.db.manager, usuario);
        const venta = await this.venta(this.db.manager, slug);
        return {
            pagos: (await this.pagos(this.db.manager, venta.id)).map(pago => this.resumen(pago, [1,2,4].includes(Number(venta.estado)))),
            historial: await this.db.query(`SELECT CAST(id AS CHAR) id,accion,usuario,motivo,antes,despues,
                DATE_FORMAT(creado_at,'%Y-%m-%d %H:%i:%s') fecha
                FROM facturacion_ajustes_pagos WHERE venta_id=? ORDER BY id DESC LIMIT 100`, [venta.id]),
        };
    }

    async ajustar(usuario: number, slug: string, pagoId: string, body: Record<string, unknown>) {
        const accion = body?.accion;
        const motivo = typeof body?.motivo === 'string' ? body.motivo.trim() : '';
        if (!/^[1-9]\d{0,19}$/.test(pagoId) || !motivo || motivo.length > 500 ||
            (accion !== 'REPROGRAMAR' && accion !== 'DIVIDIR')) {
            throw new BadRequestException('Selecciona una acción e indica el motivo del acuerdo.');
        }
        const primeraFecha = this.fecha(body.fecha);
        const segundaFecha = accion === 'DIVIDIR' ? this.fecha(body.segunda_fecha) : null;
        if (segundaFecha && segundaFecha <= primeraFecha) {
            throw new BadRequestException('La segunda parte debe quedar para una fecha posterior.');
        }

        return this.db.transaction(async db => {
            const actor = await this.facturador(db, usuario);
            const venta = await this.venta(db, slug, true);
            const pagos = await this.pagos(db, venta.id, true);
            const pago = pagos.find(fila => fila.id === pagoId);
            if (!pago) throw new NotFoundException('El pago no pertenece a esta venta.');
            const antes = this.resumen(pago);
            if (antes.version !== body.version || !antes.reprogramable || (segundaFecha && !antes.divisible)) {
                throw new ConflictException('El pago cambió o ya no admite este ajuste. Actualiza el calendario.');
            }
            const [operacion] = await db.query(`SELECT id FROM caja_operaciones_pago
                WHERE venta_id=? AND estado='PENDIENTE' LIMIT 1`, [venta.id]);
            if (operacion) throw new ConflictException('Hay un cobro de caja en trámite para esta venta.');
            if (!segundaFecha && primeraFecha === pago.fecha) {
                throw new BadRequestException('Indica una fecha diferente.');
            }

            const ahora = fechaHonduras().fecha_hora_mysql;
            const tabla = () => db.createQueryBuilder().update('pagos_contratos');
            let nuevoId: string | null = null;
            const base = { fecha_pago: primeraFecha, updated_at: ahora, inicio_mora: null, dias_mora: 0 };
            if (segundaFecha) {
                const [primera, segunda] = this.dividirImportes(pago, body.primer_monto);
                await tabla().set({ ...base, ...primera }).where('id = :id', { id: pagoId }).execute();
                const resultado = await db.createQueryBuilder().insert().into('pagos_contratos').values({
                    ...segunda, venta_id: venta.id, detalle: pago.detalle, total_abonado: 0,
                    fecha_pago: segundaFecha, estado: 1, is_mora: 0, mora: 0, inicio_mora: null,
                    dias_mora: 0, dias_gracia: pago.dias_gracia,
                    is_cobro_mora: pago.is_cobro_mora, proceso_pago_online: 0,
                    created_at: ahora, updated_at: ahora,
                }).execute();
                nuevoId = String(resultado.raw.insertId);
            } else {
                await tabla().set(base).where('id = :id', { id: pagoId }).execute();
            }

            const calendario = await this.pagos(db, venta.id, true);
            const despues = calendario.filter(fila => fila.id === pagoId || fila.id === nuevoId)
                .map(fila => this.resumen(fila));
            const vigentes = calendario.filter(fila => [1,2,3].includes(Number(fila.estado)));
            const primeraPrima = vigentes.find(fila => /\bprima\b/i.test(fila.detalle));
            await db.query(`UPDATE ventas SET fecha_prima=COALESCE(?,fecha_prima),
                fecha_vencimiento=?,updated_at=? WHERE id=?`,
                [primeraPrima?.fecha ?? null, vigentes.at(-1)?.fecha ?? primeraFecha, ahora, venta.id]);
            await db.query(`INSERT INTO facturacion_ajustes_pagos
                (venta_id,pago_id,pago_generado_id,usuario_id,usuario,accion,motivo,antes,despues,creado_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)`,
                [venta.id,pagoId,nuevoId,usuario,actor,accion,motivo,JSON.stringify(antes),JSON.stringify(despues),ahora]);
            return { pagos: despues };
        });
    }

    private async facturador(db: EntityManager, usuario: number): Promise<string> {
        const [fila] = await db.query(`SELECT u.usuario FROM users u
            JOIN inicio_modulo_users mu ON mu.user_id=u.id AND mu.active=1
            JOIN inicio_modulos m ON m.id=mu.inicio_modulo_id AND m.disable=0
            WHERE u.id=? AND u.estado=1 AND u.cliente_id IS NULL
            AND TRIM(BOTH '/' FROM m.params)='apps/facturacion' LIMIT 1`, [usuario]);
        if (!fila) throw new ForbiddenException('Esta acción requiere acceso al módulo de Facturación.');
        return fila.usuario;
    }

    private async venta(db: EntityManager, slug: string, bloquear = false) {
        const [fila] = await db.query(`SELECT CAST(id AS CHAR) id,estado FROM ventas
            WHERE slug=? AND tipo_venta=2 LIMIT 1 ${bloquear ? 'FOR UPDATE' : ''}`, [slug]);
        if (!fila) throw new NotFoundException('No se encontró la venta a crédito.');
        if (bloquear && ![1,2,4].includes(Number(fila.estado))) throw new ConflictException('La venta está cerrada o anulada.');
        return fila as { id: string; estado: number };
    }

    private pagos(db: EntityManager, venta: string, bloquear = false): Promise<Pago[]> {
        return db.query(`SELECT p.*,CAST(p.id AS CHAR) id,DATE_FORMAT(p.fecha_pago,'%Y-%m-%d') fecha
            FROM pagos_contratos p WHERE p.venta_id=? ORDER BY p.fecha_pago,p.id ${bloquear ? 'FOR UPDATE' : ''}`, [venta]);
    }

    private resumen(pago: Pago, ventaEditable = true) {
        const reprogramable = ventaEditable && Number(pago.estado) === 1 && Number(pago.saldo_actual) > 0 &&
            !Number(pago.mora) && !Number(pago.is_mora) && !Number(pago.proceso_pago_online);
        const monto = this.centavos(pago.total_pago);
        const divisible = reprogramable && monto > 1 && this.centavos(pago.total_abonado) === 0 &&
            [pago.pago_inicial,pago.saldo_actual,pago.saldo_cap].every(valor => this.centavos(valor) === monto);
        return {
            id: pago.id, detalle: pago.detalle, fecha: pago.fecha, estado: Number(pago.estado),
            monto: Number(pago.total_pago), saldo: Number(pago.saldo_actual),
            capital: pago.capital, interes: pago.interes, saldo_cap: pago.saldo_cap,
            reprogramable, divisible,
            version: createHash('sha256').update(JSON.stringify(pago)).digest('hex'),
        };
    }

    private dividirImportes(pago: Pago, monto: unknown) {
        const valor = String(monto ?? '');
        const total = this.centavos(pago.total_pago);
        const parte = this.centavos(valor);
        if (!/^\d+(?:\.\d{1,2})?$/.test(valor) || !Number.isSafeInteger(parte) || parte <= 0 || parte >= total) {
            throw new BadRequestException('El primer importe debe ser mayor que cero y menor que el total.');
        }
        const primera: Record<string, number | null> = {};
        const segunda: Record<string, number | null> = {};
        for (const campo of importes) {
            const centavos = this.centavos(pago[campo]);
            const proporcion = Math.round(centavos * (parte / total));
            primera[campo] = pago[campo] === null ? null : proporcion / 100;
            segunda[campo] = pago[campo] === null ? null : (centavos - proporcion) / 100;
        }
        // Mantiene exacta la suma de los componentes cuando el plan original la concilia.
        const capital = this.centavos(pago.capital);
        const interes = this.centavos(pago.interes);
        if (capital + interes === total) {
            primera.interes = (parte - this.centavos(primera.capital)) / 100;
            segunda.interes = (interes - this.centavos(primera.interes)) / 100;
        }
        for (const [saldo, componente] of [['saldo_capital', 'capital'], ['saldo_intereses', 'interes']] as const) {
            const pendiente = this.centavos(pago[saldo]);
            segunda[saldo] = pago[saldo];
            primera[saldo] = pendiente === 0 ? pago[saldo] :
                (pendiente + this.centavos(segunda[componente])) / 100;
        }
        if (pago.saldo_antes !== null && pago.saldo_despues !== null &&
            this.centavos(pago.saldo_antes) - this.centavos(pago.saldo_despues) === total) {
            const intermedio = (this.centavos(pago.saldo_antes) - parte) / 100;
            primera.saldo_despues = intermedio;
            segunda.saldo_antes = intermedio;
        }
        segunda.saldo_despues = pago.saldo_despues;
        return [primera, segunda];
    }

    private centavos(valor: unknown): number {
        return Math.round(Number(valor ?? 0) * 100);
    }

    private fecha(valor: unknown): string {
        const texto = typeof valor === 'string' ? valor : '';
        const fecha = new Date(texto + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || texto < '1000-01-01' ||
            !Number.isFinite(+fecha) || fecha.toISOString().slice(0, 10) !== texto) {
            throw new BadRequestException('Indica una fecha válida.');
        }
        return texto;
    }
}
