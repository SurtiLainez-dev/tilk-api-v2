import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';
import { sufijoCuentaSucursal } from '../sucursales/codigo-sucursal.js';
import type { CrearMaestraGastoDto, CrearTipoGastoDto, DatosTipoGastoDto } from './tipos-gastos.dto.js';

type Cuenta = {
    id: string;
    padre_id: string;
    codigo: string;
    nombre: string;
    nivel: number;
    naturaleza: 'DEUDORA' | 'ACREEDORA';
    permite_movimiento: number;
};

type Sucursal = { id: string; nombre: string; abreviatura: string };

@Injectable()
export class TiposGastosService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly permisos: PermisosService,
    ) {}

    private validarId(id: string): void {
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('Identificador inválido.');
        }
    }

    private async empresa(usuario: string): Promise<string> {
        await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        const [resultado] = await this.dataSource.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresa FROM users WHERE id = ? AND estado = 1',
            [usuario],
        );
        if (!resultado?.empresa || resultado.empresa === '0') {
            throw new ForbiddenException('El usuario no tiene una empresa activa asignada.');
        }
        return resultado.empresa;
    }

    private async escribir<T>(usuario: string, operacion: (em: EntityManager, empresa: string) => Promise<T>) {
        const empresa = await this.empresa(usuario);
        return this.dataSource.transaction(async em => {
            // El motor contable y la configuración de sucursales usan el mismo bloqueo.
            const [fila] = await em.query('SELECT id FROM datos_empresas WHERE id = ? FOR UPDATE', [empresa]);
            if (!fila) throw new ForbiddenException('La empresa asignada no existe.');
            return operacion(em, empresa);
        });
    }

    private async sucursal(em: EntityManager, empresa: string, id: string): Promise<Sucursal> {
        this.validarId(id);
        const [sucursal] = await em.query(
            `SELECT CAST(id AS CHAR) id, nombre, abreviatura FROM sucursals
             WHERE id = ? AND empresa_contable_tk2_id = ?`, [id, empresa],
        );
        if (!sucursal) throw new NotFoundException('Sucursal no encontrada en la empresa.');
        return sucursal;
    }

    async listar(usuario: string) {
        const empresa = await this.empresa(usuario);
        return this.dataSource.query(
            `SELECT CAST(t.id AS CHAR) id, t.nombre, t.detalle, CAST(t.sucursal_id AS CHAR) sucursal_id,
                    s.nombre sucursal, CAST(t.tk2_cuenta_id AS CHAR) cuenta_id,
                    c.codigo cuenta_codigo, m.nombre maestra
             FROM tk2_ct_tipos_gastos t
             JOIN sucursals s ON s.id = t.sucursal_id AND s.empresa_contable_tk2_id = t.empresa_id
             JOIN tk2_ct_cuentas c ON c.empresa_id = t.empresa_id AND c.id = t.tk2_cuenta_id
             JOIN tk2_ct_cuentas m ON m.empresa_id = c.empresa_id AND m.id = c.padre_id
             WHERE t.empresa_id = ? ORDER BY s.nombre, t.nombre, t.id`, [empresa],
        );
    }

    async opciones(usuario: string) {
        const empresa = await this.empresa(usuario);
        const sucursales = await this.dataSource.query(
            `SELECT CAST(id AS CHAR) id, nombre, abreviatura FROM sucursals
             WHERE empresa_contable_tk2_id = ? ORDER BY nombre, id`, [empresa],
        );
        const maestras = await this.dataSource.query(
            `SELECT CAST(m.id AS CHAR) id, m.codigo, m.nombre, m.descripcion detalle,
                    g.codigo grupo, g.nombre grupo_nombre
             FROM tk2_ct_cuentas m
             JOIN tk2_ct_cuentas g ON g.empresa_id = m.empresa_id AND g.id = m.padre_id
             WHERE m.empresa_id = ? AND g.codigo IN ('6.1', '6.2')
               AND g.clase = 'GASTO' AND g.activa = 1 AND m.clase = 'GASTO' AND m.activa = 1
             ORDER BY m.codigo`, [empresa],
        );
        return { sucursales, maestras };
    }

    async cuentas(usuario: string, id: string) {
        const empresa = await this.empresa(usuario);
        await this.sucursal(this.dataSource.manager, empresa, id);
        return this.dataSource.query(
            `SELECT CAST(c.id AS CHAR) id, c.codigo, c.nombre, CAST(m.id AS CHAR) maestra_id,
                    m.nombre maestra, CAST(t.id AS CHAR) tipo_id, t.nombre tipo_nombre
             FROM tk2_ct_cuentas c
             JOIN tk2_ct_cuentas m ON m.empresa_id = c.empresa_id AND m.id = c.padre_id
             JOIN tk2_ct_cuentas g ON g.empresa_id = m.empresa_id AND g.id = m.padre_id
             LEFT JOIN tk2_ct_tipos_gastos t ON t.empresa_id = c.empresa_id AND t.tk2_cuenta_id = c.id
             WHERE c.empresa_id = ? AND c.codigo = CONCAT(m.codigo, ?)
               AND g.codigo IN ('6.1', '6.2') AND g.clase = 'GASTO' AND g.activa = 1
               AND m.activa = 1 AND m.clase = 'GASTO'
               AND c.activa = 1 AND c.clase = 'GASTO' AND c.permite_movimiento = 1
               AND c.naturaleza = m.naturaleza
             ORDER BY c.codigo`, [empresa, sufijoCuentaSucursal(id)],
        );
    }

    private async maestra(em: EntityManager, empresa: string, id: string): Promise<Cuenta> {
        this.validarId(id);
        const [cuenta] = await em.query(
            `SELECT CAST(m.id AS CHAR) id, CAST(m.padre_id AS CHAR) padre_id,
                    m.codigo, m.nombre, m.nivel, m.naturaleza, m.permite_movimiento
             FROM tk2_ct_cuentas m
             JOIN tk2_ct_cuentas g ON g.empresa_id = m.empresa_id AND g.id = m.padre_id
             WHERE m.empresa_id = ? AND m.id = ? AND g.codigo IN ('6.1', '6.2')
               AND g.clase = 'GASTO' AND g.activa = 1 AND m.clase = 'GASTO' AND m.activa = 1`, [empresa, id],
        );
        if (!cuenta) throw new NotFoundException('Cuenta maestra de gastos no disponible.');
        return cuenta;
    }

    private async validarNombreMaestra(em: EntityManager, empresa: string, padre: string, nombre: string, id?: string) {
        const [duplicada] = await em.query(
            `SELECT id FROM tk2_ct_cuentas WHERE empresa_id = ? AND padre_id = ? AND nombre = ?
               ${id ? 'AND id <> ?' : ''} LIMIT 1`, id ? [empresa, padre, nombre, id] : [empresa, padre, nombre],
        );
        if (duplicada) throw new ConflictException('Ya existe una cuenta con ese nombre en el grupo.');
    }

    private async insertarCuenta(
        em: EntityManager, empresa: string, usuario: string, padre: Cuenta,
        codigo: string, nombre: string, detalle: string | null, movimiento: boolean,
    ): Promise<string> {
        if (codigo.length > 40) throw new ConflictException('El código supera la longitud del catálogo.');
        const slug = randomUUID();
        await em.query(
            `INSERT INTO tk2_ct_cuentas
                (slug, empresa_id, padre_id, codigo, nombre, descripcion, clase, naturaleza,
                 nivel, permite_movimiento, created_by)
             VALUES (?, ?, ?, ?, ?, ?, 'GASTO', ?, ?, ?, ?)`,
            [slug, empresa, padre.id, codigo, nombre, detalle, padre.naturaleza, Number(padre.nivel) + 1,
                Number(movimiento), usuario],
        );
        const [cuenta] = await em.query('SELECT CAST(id AS CHAR) id FROM tk2_ct_cuentas WHERE slug = ?', [slug]);
        return cuenta.id;
    }

    async crearMaestra(usuario: string, dto: CrearMaestraGastoDto) {
        return this.escribir(usuario, async (em, empresa) => {
            const [grupo]: Cuenta[] = await em.query(
                `SELECT CAST(id AS CHAR) id, codigo, nivel, naturaleza FROM tk2_ct_cuentas
                 WHERE empresa_id = ? AND codigo = ? AND activa = 1 AND clase = 'GASTO'
                   AND permite_movimiento = 0`, [empresa, dto.grupo],
            );
            if (!grupo) throw new NotFoundException('Grupo de gastos no disponible.');
            const nombre = dto.nombre.trim();
            await this.validarNombreMaestra(em, empresa, grupo.id, nombre);
            const prefijo = grupo.codigo + '.';
            const cuentas: Array<{ codigo: string }> = await em.query(
                'SELECT codigo FROM tk2_ct_cuentas WHERE empresa_id = ? AND codigo LIKE ?',
                [empresa, prefijo + '%'],
            );
            let mayor = 0n;
            for (const cuenta of cuentas) {
                const sufijo = cuenta.codigo.slice(prefijo.length);
                if (/^\d+$/.test(sufijo)) {
                    const valor = BigInt(sufijo);
                    if (valor > mayor) mayor = valor;
                }
            }
            const codigo = prefijo + String(mayor + 1n).padStart(2, '0');
            const id = await this.insertarCuenta(em, empresa, usuario, grupo, codigo, nombre, dto.detalle?.trim() || null, false);
            return { id, codigo, nombre };
        });
    }

    async editarMaestra(usuario: string, id: string, dto: DatosTipoGastoDto) {
        return this.escribir(usuario, async (em, empresa) => {
            const maestra = await this.maestra(em, empresa, id);
            const nombre = dto.nombre.trim();
            await this.validarNombreMaestra(em, empresa, maestra.padre_id, nombre, id);
            await em.query(
                'UPDATE tk2_ct_cuentas SET nombre = ?, descripcion = ?, updated_by = ? WHERE empresa_id = ? AND id = ?',
                [nombre, dto.detalle?.trim() || null, usuario, empresa, id],
            );
            return { id, codigo: maestra.codigo, nombre };
        });
    }

    private async prepararMaestra(em: EntityManager, empresa: string, usuario: string, cuenta: Cuenta) {
        if (Number(cuenta.permite_movimiento) !== 1) return;
        const [uso] = await em.query(
            `SELECT (
                EXISTS (SELECT 1 FROM tk2_ct_movimientos WHERE empresa_id = ? AND cuenta_id = ?)
                OR EXISTS (SELECT 1 FROM tk2_ct_configuraciones WHERE empresa_id = ? AND cuenta_id = ? AND activa = 1)
                OR EXISTS (SELECT 1 FROM tk2_ct_tipos_gastos WHERE empresa_id = ? AND tk2_cuenta_id = ?)
             ) enUso`, [empresa, cuenta.id, empresa, cuenta.id, empresa, cuenta.id],
        );
        if (Number(uso.enUso) === 1) {
            throw new ConflictException('La cuenta maestra está en uso como cuenta de movimiento.');
        }
        await em.query(
            'UPDATE tk2_ct_cuentas SET permite_movimiento = 0, updated_by = ? WHERE empresa_id = ? AND id = ?',
            [usuario, empresa, cuenta.id],
        );
    }

    async crear(usuario: string, dto: CrearTipoGastoDto) {
        this.validarId(dto.cuenta_id);
        return this.escribir(usuario, async (em, empresa) => {
            const sucursal = await this.sucursal(em, empresa, dto.sucursal_id);
            let maestraId = dto.cuenta_id;
            if (dto.modo === 'SUBCUENTA') {
                const [cuenta] = await em.query(
                    'SELECT CAST(padre_id AS CHAR) padre FROM tk2_ct_cuentas WHERE empresa_id = ? AND id = ?',
                    [empresa, dto.cuenta_id],
                );
                if (!cuenta?.padre) throw new NotFoundException('Subcuenta de gastos no disponible.');
                maestraId = cuenta.padre;
            }
            const maestra = await this.maestra(em, empresa, maestraId);
            const codigo = maestra.codigo + sufijoCuentaSucursal(sucursal.id);
            const [existente] = await em.query(
                `SELECT CAST(id AS CHAR) id, CAST(padre_id AS CHAR) padre_id, clase,
                        naturaleza, activa, permite_movimiento
                 FROM tk2_ct_cuentas WHERE empresa_id = ? AND codigo = ?`, [empresa, codigo],
            );
            if (dto.modo === 'SUBCUENTA' && existente?.id !== dto.cuenta_id) {
                throw new BadRequestException('La subcuenta seleccionada no corresponde a esta sucursal.');
            }
            if (existente && (existente.padre_id !== maestra.id || existente.clase !== 'GASTO' ||
                existente.naturaleza !== maestra.naturaleza || Number(existente.activa) !== 1 ||
                Number(existente.permite_movimiento) !== 1)) {
                throw new ConflictException('La subcuenta de la sucursal tiene una configuración incompatible.');
            }
            if (existente) {
                const [ocupada] = await em.query(
                    'SELECT nombre FROM tk2_ct_tipos_gastos WHERE empresa_id = ? AND tk2_cuenta_id = ?',
                    [empresa, existente.id],
                );
                if (ocupada) throw new ConflictException(`La subcuenta ya está vinculada a «${ocupada.nombre}».`);
            }
            await this.prepararMaestra(em, empresa, usuario, maestra);
            const cuentaId = existente?.id ??
                await this.insertarCuenta(em, empresa, usuario, maestra, codigo, sucursal.nombre, null, true);
            await em.query(
                `INSERT INTO tk2_ct_tipos_gastos (empresa_id, sucursal_id, tk2_cuenta_id, nombre, detalle, created_by)
                 VALUES (?, ?, ?, ?, ?, ?)`, [empresa, sucursal.id, cuentaId, dto.nombre.trim(),
                    dto.detalle?.trim() || null, usuario],
            );
            const [tipo] = await em.query(
                'SELECT CAST(id AS CHAR) id FROM tk2_ct_tipos_gastos WHERE empresa_id = ? AND tk2_cuenta_id = ?',
                [empresa, cuentaId],
            );
            return { id: tipo.id, codigo, subcuenta_creada: !existente };
        });
    }

    async editar(usuario: string, id: string, dto: DatosTipoGastoDto) {
        this.validarId(id);
        return this.escribir(usuario, async (em, empresa) => {
            const [tipo] = await em.query(
                `SELECT t.id FROM tk2_ct_tipos_gastos t
                 JOIN sucursals s ON s.id = t.sucursal_id AND s.empresa_contable_tk2_id = t.empresa_id
                 WHERE t.empresa_id = ? AND t.id = ?`, [empresa, id],
            );
            if (!tipo) throw new NotFoundException('Tipo de gasto no disponible.');
            await em.query(
                'UPDATE tk2_ct_tipos_gastos SET nombre = ?, detalle = ?, updated_by = ? WHERE empresa_id = ? AND id = ?',
                [dto.nombre.trim(), dto.detalle?.trim() || null, usuario, empresa, id],
            );
            return { id };
        });
    }
}
