import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { BuscarCuentasDto } from './dto/buscar-cuentas.dto.js';

import type {
    CuentaContable,
    CuentaContableRow,
    CatalogoListadoRespuesta,
    CatalogoDetalleRespuesta,
    CatalogoHijasRespuesta,
} from './types/catalogo.types.js';

@Injectable()
export class CatalogoService {

    constructor(private readonly dataSource: DataSource) {}

    // ==========================================
    // CONSULTA BASE
    // ==========================================

    private readonly consultaBase = `
        SELECT
            c.slug,
            c.codigo,
            c.nombre,
            c.descripcion,
            c.clase,
            c.naturaleza,
            c.nivel,
            c.permite_movimiento,
            c.activa,
            p.slug AS padre_slug,
            (
                SELECT COUNT(*)
                FROM tk2_ct_cuentas h
                WHERE h.padre_id = c.id
                  AND h.empresa_id = c.empresa_id
            ) AS cantidad_hijas

        FROM tk2_ct_cuentas c

        LEFT JOIN tk2_ct_cuentas p
            ON p.id = c.padre_id
            AND p.empresa_id = c.empresa_id
    `;

    // ==========================================
    // FORMATEAR CUENTA
    // ==========================================

    private formatearCuenta(row: CuentaContableRow): CuentaContable {

        const cantidadHijas = Number(row.cantidad_hijas);

        return {
            slug: row.slug,
            codigo: row.codigo,
            nombre: row.nombre,
            descripcion: row.descripcion,
            clase: row.clase,
            naturaleza: row.naturaleza,
            nivel: Number(row.nivel),
            permite_movimiento: Number(row.permite_movimiento) === 1,
            activa: Number(row.activa) === 1,
            padre_slug: row.padre_slug,
            cantidad_hijas: cantidadHijas,
            tiene_hijas: cantidadHijas > 0,
        };
    }

    // ==========================================
    // VALIDAR EMPRESA
    // ==========================================

    private validarEmpresa(empresaId: string): void {

        if (!empresaId || !/^[1-9]\d*$/.test(empresaId)) {
            throw new BadRequestException('La empresa no es válida.');
        }

    }

    // ==========================================
    // OBTENER CUENTAS PRINCIPALES
    // ==========================================

    async obtenerRaices(empresaId: string): Promise<CatalogoListadoRespuesta> {

        this.validarEmpresa(empresaId);

        const rows: CuentaContableRow[] = await this.dataSource.query(`
            ${this.consultaBase}
            WHERE c.empresa_id = ?
              AND c.padre_id IS NULL
            ORDER BY c.codigo ASC
        `, [empresaId]);

        const cuentas = rows.map(row => this.formatearCuenta(row));

        return {
            cuentas,
            total: cuentas.length,
        };

    }

    // ==========================================
    // OBTENER UNA CUENTA
    // ==========================================

    async obtenerCuenta(empresaId: string, slug: string): Promise<CatalogoDetalleRespuesta> {

        this.validarEmpresa(empresaId);

        const rows: CuentaContableRow[] = await this.dataSource.query(`
            ${this.consultaBase}
            WHERE c.empresa_id = ?
              AND c.slug = ?
            LIMIT 1
        `, [empresaId, slug]);

        const cuenta = rows[0];

        if (!cuenta) throw new NotFoundException('La cuenta contable no existe.');

        return {
            cuenta: this.formatearCuenta(cuenta),
        };

    }

    // ==========================================
    // OBTENER CUENTAS HIJAS
    // ==========================================

    async obtenerHijas(empresaId: string, slug: string): Promise<CatalogoHijasRespuesta> {

        this.validarEmpresa(empresaId);

        const { cuenta: padre } = await this.obtenerCuenta(empresaId, slug);

        const rows: CuentaContableRow[] = await this.dataSource.query(`
            ${this.consultaBase}
            WHERE c.empresa_id = ?
              AND p.slug = ?
            ORDER BY c.codigo ASC
        `, [empresaId, slug]);

        const cuentas = rows.map(row => this.formatearCuenta(row));

        return {
            padre,
            cuentas,
            total: cuentas.length,
        };

    }

    // ==========================================
    // BUSCAR CUENTAS CONTABLES
    // ==========================================

    async buscar(empresaId: string, dto: BuscarCuentasDto): Promise<CatalogoListadoRespuesta> {

        this.validarEmpresa(empresaId);

        const buscar = dto.buscar?.trim() ?? '';
        const limite = Math.min(Math.max(Math.trunc(Number(dto.limite) || 50), 1), 100);

        if (!buscar) return { cuentas: [], total: 0 };

        const termino = buscar.replace(/[!%_]/g, caracter => `!${caracter}`);

        const rows: CuentaContableRow[] = await this.dataSource.query(`
            ${this.consultaBase}
            WHERE c.empresa_id = ?
              AND (
                  c.codigo LIKE ? ESCAPE '!'
                  OR c.nombre LIKE ? ESCAPE '!'
              )
            ORDER BY
                CASE
                    WHEN c.codigo = ? THEN 0
                    WHEN c.codigo LIKE ? ESCAPE '!' THEN 1
                    ELSE 2
                END,
                c.codigo ASC
            LIMIT ?
        `, [
            empresaId,
            `%${termino}%`,
            `%${termino}%`,
            buscar,
            `${termino}%`,
            limite,
        ]);

        const cuentas = rows.map(row => this.formatearCuenta(row));

        return {
            cuentas,
            total: cuentas.length,
        };

    }

}