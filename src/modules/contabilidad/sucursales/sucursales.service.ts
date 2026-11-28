import {
    BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';
import type { EditarSucursalDto } from './sucursales.controller.js';
import { CAJA_CHICA, CAJA_GENERAL, CUENTAS_MAESTRAS, MAESTRAS_CON_CAJAS, PENDIENTE_DEPOSITO } from './cuentas-maestras.js';
import { sufijoCuentaSucursal } from './codigo-sucursal.js';

const CAMPOS_SUCURSAL = `CAST(id AS CHAR) id, nombre, abreviatura, direccion_completa,
    email, telefono, is_contable_tk2`;

type Sucursal = {
    id: string;
    nombre: string;
    abreviatura: string;
    direccion_completa: string;
    email: string | null;
    telefono: string | null;
    is_contable_tk2: number;
};

type Cuenta = {
    id: string;
    padre_id: string | null;
    codigo: string;
    nombre: string;
    clase: string;
    naturaleza: string;
    nivel: number;
    activa: number;
    permite_movimiento: number;
};

type Subcuenta = { codigo: string; nombre: string; movimiento: boolean; existente: boolean };

@Injectable()
export class SucursalesContablesService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly permisos: PermisosService,
    ) {}

    private async empresa(usuarioId: string): Promise<string> {
        await this.permisos.verificarAccesoModulo(usuarioId, 'contabilidad');
        const [usuario] = await this.dataSource.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresa FROM users WHERE id = ? AND estado = 1',
            [usuarioId],
        );
        if (!usuario?.empresa || usuario.empresa === '0') {
            throw new ForbiddenException('El usuario no tiene una empresa activa asignada.');
        }
        return usuario.empresa;
    }

    private async sucursal(manager: EntityManager, empresa: string, id: string, bloquear = false): Promise<Sucursal> {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('ID de sucursal inválido.');
        }
        const [sucursal] = await manager.query(
            `SELECT ${CAMPOS_SUCURSAL} FROM sucursals
             WHERE id = ? AND empresa_contable_tk2_id = ? ${bloquear ? 'FOR UPDATE' : ''}`,
            [id, empresa],
        );
        if (!sucursal) throw new NotFoundException('Sucursal no encontrada en la empresa.');
        return sucursal;
    }

    private async cajas(manager: EntityManager, id: string, bloquear = false) {
        const bloqueo = bloquear ? 'FOR UPDATE' : '';
        const generales: Array<{ id: string; slug: string; codigo: string; num_caja: number; activa: number | null }> =
            await manager.query(
                `SELECT CAST(id AS CHAR) id, slug, codigo, num_caja, activa
                 FROM cajas WHERE sucursal_id = ? ORDER BY id ${bloqueo}`, [id],
            );
        const chicas: Array<{ id: string; nombre: string; total_actual: number | null; fecha_finalizacion: string | null }> =
            await manager.query(
                `SELECT CAST(id AS CHAR) id, nombre, total_actual,
                        DATE_FORMAT(fecha_finalizacion, '%Y-%m-%d') fecha_finalizacion
                 FROM caja_chicas WHERE sucursal_id = ? ORDER BY id ${bloqueo}`, [id],
            );
        return { generales, chicas };
    }

    async listar(usuarioId: string): Promise<Sucursal[]> {
        const empresa = await this.empresa(usuarioId);
        return this.dataSource.query(
            `SELECT ${CAMPOS_SUCURSAL} FROM sucursals WHERE empresa_contable_tk2_id = ? ORDER BY nombre, id`,
            [empresa],
        );
    }

    async detalle(usuarioId: string, id: string) {
        const empresa = await this.empresa(usuarioId);
        const manager = this.dataSource.manager;
        const sucursal = await this.sucursal(manager, empresa, id);
        return { sucursal, ...await this.cajas(manager, id) };
    }

    async editar(usuarioId: string, id: string, dto: EditarSucursalDto) {
        const empresa = await this.empresa(usuarioId);
        return this.dataSource.transaction(async manager => {
            await this.sucursal(manager, empresa, id, true);
            await manager.query(
                `UPDATE sucursals SET nombre = ?, abreviatura = ?, direccion_completa = ?,
                    email = ?, telefono = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND empresa_contable_tk2_id = ?`,
                [dto.nombre.trim(), dto.abreviatura.trim(), dto.direccion_completa.trim(),
                    dto.email ?? null, dto.telefono?.trim() || null, id, empresa],
            );
            return this.sucursal(manager, empresa, id);
        });
    }

    private verificarExistente(
        cuenta: Cuenta | undefined, padreId: string | undefined, maestra: Cuenta, subcuenta: Subcuenta,
    ) {
        if (!cuenta) return;
        if (!padreId || cuenta.padre_id !== padreId || cuenta.clase !== maestra.clase ||
            cuenta.naturaleza !== maestra.naturaleza || Number(cuenta.activa) !== 1 ||
            Number(cuenta.permite_movimiento) !== Number(subcuenta.movimiento)) {
            throw new ConflictException(`La cuenta ${subcuenta.codigo} existe con una configuración incompatible.`);
        }
    }

    private async preparar(manager: EntityManager, empresa: string, sucursal: Sucursal, bloquear = false) {
        const cajas = await this.cajas(manager, sucursal.id, bloquear);
        // Base 36 conserva el ID estable y permite IDs BIGINT en códigos de 40 caracteres.
        const sufijo = sufijoCuentaSucursal(sucursal.id);
        const candidatas = CUENTAS_MAESTRAS.map(codigo => {
            const codigoSucursal = codigo + sufijo;
            const cajasDelRubro = codigo === CAJA_CHICA ? cajas.chicas.map(caja => ({
                codigo: `${codigoSucursal}.C${BigInt(caja.id).toString(36).toUpperCase()}`,
                nombre: `Caja chica · ${caja.nombre}`,
            })) : MAESTRAS_CON_CAJAS.has(codigo) ? cajas.generales.map(caja => ({
                codigo: `${codigoSucursal}.C${BigInt(caja.id).toString(36).toUpperCase()}`,
                nombre: `${codigo === PENDIENTE_DEPOSITO ? 'Pendiente de depósito' : 'Caja general'} · ${caja.codigo}`,
            })) : [];
            return { codigo, codigoSucursal, cajasDelRubro };
        });
        const codigos = candidatas.flatMap(item =>
            [item.codigo, item.codigoSucursal, ...item.cajasDelRubro.map(caja => caja.codigo)]);
        const cuentas = new Map<string, Cuenta>();
        // Se consulta por lotes para mantener acotado el número de parámetros.
        for (let offset = 0; offset < codigos.length; offset += 500) {
            const lote = codigos.slice(offset, offset + 500);
            const filas: Cuenta[] = await manager.query(
                `SELECT CAST(id AS CHAR) id, CAST(padre_id AS CHAR) padre_id, codigo, nombre,
                        clase, naturaleza, nivel, activa, permite_movimiento
                 FROM tk2_ct_cuentas WHERE empresa_id = ? AND codigo IN (${lote.map(() => '?').join(',')})
                 ${bloquear ? 'FOR UPDATE' : ''}`,
                [empresa, ...lote],
            );
            for (const fila of filas) cuentas.set(fila.codigo, fila);
        }

        const grupos = candidatas.map(({ codigo, codigoSucursal, cajasDelRubro }) => {
            const maestra = cuentas.get(codigo);
            const existente = cuentas.get(codigoSucursal);
            const subcuenta: Subcuenta = {
                codigo: codigoSucursal, nombre: existente?.nombre ?? sucursal.nombre,
                movimiento: !MAESTRAS_CON_CAJAS.has(codigo), existente: Boolean(existente),
            };
            const hijas = cajasDelRubro.map(caja => ({
                ...caja, nombre: cuentas.get(caja.codigo)?.nombre ?? caja.nombre,
                movimiento: true, existente: cuentas.has(caja.codigo),
            }));
            return { codigo, maestra, subcuenta, hijas };
        });
        const maestrosBloqueados: Array<{ codigo: string; motivo: string }> = [];
        const maestrasConMovimiento = grupos.flatMap(({ maestra }) =>
            maestra && Number(maestra.permite_movimiento) === 1 ? [maestra.id] : []);
        const enUso = new Set<string>();
        if (maestrasConMovimiento.length) {
            const placeholders = maestrasConMovimiento.map(() => '?').join(',');
            const filas: Array<{ id: string }> = await manager.query(
                `SELECT CAST(id AS CHAR) id FROM tk2_ct_cuentas c
                 WHERE c.empresa_id = ? AND c.id IN (${placeholders}) AND (
                    EXISTS (SELECT 1 FROM tk2_ct_movimientos m WHERE m.cuenta_id = c.id)
                    OR EXISTS (SELECT 1 FROM tk2_ct_configuraciones cf
                               WHERE cf.cuenta_id = c.id AND cf.activa = 1))`,
                [empresa, ...maestrasConMovimiento],
            );
            for (const fila of filas) enUso.add(fila.id);
        }
        for (const { codigo, maestra, subcuenta, hijas } of grupos) {
            if (!maestra || Number(maestra.activa) !== 1) {
                maestrosBloqueados.push({ codigo, motivo: 'Falta la cuenta maestra o está inactiva.' });
                continue;
            }
            if (enUso.has(maestra.id)) {
                maestrosBloqueados.push({ codigo, motivo: 'La maestra tiene movimientos o una configuración activa.' });
            }
            try {
                const rama = cuentas.get(subcuenta.codigo);
                this.verificarExistente(rama, maestra.id, maestra, subcuenta);
                for (const hija of hijas) this.verificarExistente(cuentas.get(hija.codigo), rama?.id, maestra, hija);
                if ([subcuenta, ...hijas].some(cuenta => cuenta.codigo.length > 40)) {
                    throw new ConflictException('El código supera la longitud permitida por el catálogo.');
                }
            } catch (error) {
                if (!(error instanceof ConflictException)) throw error;
                maestrosBloqueados.push({ codigo, motivo: error.message });
            }
        }
        const revision = createHash('sha256').update(JSON.stringify(grupos.map(grupo => [
            grupo.maestra?.id, grupo.maestra?.nombre, grupo.subcuenta.codigo, grupo.subcuenta.nombre,
            grupo.hijas.map(hija => [hija.codigo, hija.nombre]),
        ]))).digest('hex');
        return { cuentas, grupos, maestrosBloqueados, revision };
    }

    async previsualizar(usuarioId: string, id: string) {
        const empresa = await this.empresa(usuarioId);
        const manager = this.dataSource.manager;
        const sucursal = await this.sucursal(manager, empresa, id);
        const plan = await this.preparar(manager, empresa, sucursal);
        return {
            revision: plan.revision,
            bloqueos: plan.maestrosBloqueados,
            grupos: plan.grupos.map(({ codigo, maestra, subcuenta, hijas }) => ({
                codigo, nombre: maestra?.nombre ?? codigo,
                convertirEnAgrupadora: Number(maestra?.permite_movimiento) === 1,
                subcuenta, hijas,
            })),
        };
    }

    private async insertar(
        manager: EntityManager, empresa: string, usuario: string, padreId: string,
        maestra: Cuenta, nivel: number, cuenta: Subcuenta,
    ): Promise<string> {
        const slug = randomUUID();
        await manager.query(
            `INSERT INTO tk2_ct_cuentas
             (slug, empresa_id, padre_id, codigo, nombre, clase, naturaleza, nivel,
              permite_movimiento, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [slug, empresa, padreId, cuenta.codigo, cuenta.nombre, maestra.clase, maestra.naturaleza,
                nivel, Number(cuenta.movimiento), usuario],
        );
        const [creada] = await manager.query('SELECT CAST(id AS CHAR) id FROM tk2_ct_cuentas WHERE slug = ?', [slug]);
        return creada.id;
    }

    async configurar(usuarioId: string, id: string, revision: string) {
        const empresa = await this.empresa(usuarioId);
        return this.dataSource.transaction(async manager => {
            // El motor usa el mismo bloqueo de empresa antes de registrar partidas.
            await manager.query('SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE', [empresa]);
            const sucursal = await this.sucursal(manager, empresa, id, true);
            const plan = await this.preparar(manager, empresa, sucursal, true);
            if (plan.revision !== revision) {
                throw new ConflictException('La configuración cambió. Vuelve a abrir la vista previa.');
            }
            if (plan.maestrosBloqueados.length) {
                const motivos = plan.maestrosBloqueados.map(item => `${item.codigo}: ${item.motivo}`);
                throw new ConflictException(motivos.join(' '));
            }
            let creadas = 0;
            for (const { maestra, subcuenta, hijas } of plan.grupos) {
                if (!maestra) throw new ConflictException('Hay cuentas maestras pendientes.');
                if (Number(maestra.permite_movimiento) === 1) {
                    await manager.query(
                        'UPDATE tk2_ct_cuentas SET permite_movimiento = 0, updated_by = ? WHERE empresa_id = ? AND id = ?',
                        [usuarioId, empresa, maestra.id],
                    );
                }
                const ramaId = plan.cuentas.get(subcuenta.codigo)?.id ??
                    await this.insertar(manager, empresa, usuarioId, maestra.id, maestra, maestra.nivel + 1, subcuenta);
                if (!subcuenta.existente) creadas++;
                for (const hija of hijas) {
                    if (hija.existente) continue;
                    await this.insertar(manager, empresa, usuarioId, ramaId, maestra, maestra.nivel + 2, hija);
                    creadas++;
                }
            }
            await manager.query(
                'UPDATE sucursals SET is_contable_tk2 = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND empresa_contable_tk2_id = ?',
                [id, empresa],
            );
            return { creadas, is_contable_tk2: 1 };
        });
    }
}
