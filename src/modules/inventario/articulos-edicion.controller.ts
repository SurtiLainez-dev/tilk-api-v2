import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Query, Req } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { Articulos } from '../../database/entities/articulos.entity.js';

const textos = {
    nombre_articulo: 50, modelo: 50, referencia_fabricante: 80,
    codigo_barras: 80, codigo_proveedor: 50, descripcion_corta: 100,
};
const relaciones = { marca_id: 'marcas', sub_familia_articulo_id: 'sub_familia_articulos' };
const indicadores = ['requiere_codigo_barra', 'genera_codigo_barra', 'is_compuesto', 'is_motocicleta', 'is_online'];
const cantidades = ['precio_costo', 'stock_minimo', 'stock_maximo'];

@Controller('contabilidad/inventario/articulos')
export class ArticulosEdicionController {
    constructor(private readonly db: DataSource, private readonly permisos: PermisosService) {}

    @Get()
    async listar(@Req() req: AuthenticatedRequest, @Query('q') q?: string, @Query('pagina') pagina?: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        const page = Number(pagina ?? 1);
        if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) {
            throw new BadRequestException('Página inválida.');
        }
        const busqueda = typeof q === 'string' ? q.trim().slice(0, 120) : '';
        const base = this.db.getRepository(Articulos).createQueryBuilder('a')
            .leftJoin('marcas', 'm', 'm.id = a.marca_id')
            .leftJoin('proveedors', 'p', 'p.id = m.proveedor_id');
        if (busqueda) {
            base.where(
                '(a.nombre_articulo LIKE :q OR a.modelo LIKE :q OR a.codigo_sistema LIKE :q OR a.codigo_barras LIKE :q OR m.nombre LIKE :q OR p.nombre LIKE :q)',
                { q: '%' + busqueda + '%' },
            );
        }
        const porPagina = 30;
        const [total, articulos] = await Promise.all([
            base.clone().getCount(),
            base.select(['a.id AS id', 'a.slug AS slug', 'a.nombre_articulo AS nombre_articulo',
                'a.modelo AS modelo', 'a.codigo_sistema AS codigo_sistema', 'a.codigo_barras AS codigo_barras',
                'm.nombre AS marca', 'p.nombre AS proveedor'])
                .orderBy('a.nombre_articulo', 'ASC').addOrderBy('a.id', 'ASC')
                .offset((page - 1) * porPagina).limit(porPagina).getRawMany(),
        ]);
        return { articulos, total, porPagina };
    }

    @Get('opciones')
    async opciones(@Req() req: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        const [marcas, subfamilias] = await Promise.all([
            this.db.query('SELECT m.id, m.nombre, p.nombre AS proveedor FROM marcas m LEFT JOIN proveedors p ON p.id = m.proveedor_id ORDER BY m.nombre, m.id'),
            this.db.query('SELECT s.id, s.nombre, f.nombre AS familia FROM sub_familia_articulos s LEFT JOIN familia_articulos f ON f.id = s.familia_articulo_id ORDER BY s.nombre, s.id'),
        ]);
        return { marcas, subfamilias };
    }

    @Get(':slug')
    async detalle(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.buscar(slug);
    }

    @Patch(':slug')
    async actualizar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Body() body: unknown) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        const articulo = await this.buscar(slug);
        const cambios = await this.validar(body);
        const campos = Object.keys(cambios);
        const valores = campos.map(campo => cambios[campo]);
        await this.db.query(
            'UPDATE articulos SET ' + campos.map(campo => campo + ' = ?').join(', ')
                + ', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND slug = ?',
            [...valores, articulo.id, slug],
        );
        return this.buscar(slug);
    }

    private async buscar(slug: string) {
        const coincidencias = await this.db.getRepository(Articulos).find({ where: { slug }, take: 2 });
        if (!coincidencias.length) throw new NotFoundException('Artículo no encontrado.');
        if (coincidencias.length > 1) throw new ConflictException('El slug está asignado a más de un artículo.');
        return coincidencias[0]!;
    }

    private async validar(body: unknown): Promise<Record<string, unknown>> {
        if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
            throw new BadRequestException('Envía al menos un campo editable.');
        }
        const datos: Record<string, unknown> = {};
        for (const [campo, valor] of Object.entries(body)) {
            if (Object.hasOwn(textos, campo)) {
                const limite = textos[campo as keyof typeof textos];
                const limpio = typeof valor === 'string' ? valor.trim() : valor;
                if ((limpio !== null && (typeof limpio !== 'string' || [...limpio].length > limite))
                    || (campo === 'nombre_articulo' && !limpio)) {
                    throw new BadRequestException('Valor inválido para ' + campo);
                }
                datos[campo] = limpio || null;
            } else if (Object.hasOwn(relaciones, campo)) {
                const tabla = relaciones[campo as keyof typeof relaciones];
                if (typeof valor !== 'string' || !/^[1-9][0-9]{0,19}$/.test(valor)
                    || !(await this.db.query('SELECT id FROM ' + tabla + ' WHERE id = ?', [valor])).length) {
                    throw new BadRequestException('Selección inválida para ' + campo);
                }
                datos[campo] = valor;
            } else if (indicadores.includes(campo)) {
                if (typeof valor !== 'boolean') throw new BadRequestException('Valor inválido para ' + campo);
                datos[campo] = Number(valor);
            } else if (cantidades.includes(campo)) {
                if (valor !== null && (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0
                    || (campo !== 'precio_costo' && (!Number.isInteger(valor) || valor > 2147483647)))) {
                    throw new BadRequestException('Valor inválido para ' + campo);
                }
                datos[campo] = valor;
            } else if (campo === 'colores') {
                if (valor !== null && typeof valor !== 'object') {
                    throw new BadRequestException('Los colores deben ser una lista o un objeto JSON.');
                }
                datos[campo] = valor === null ? null : JSON.stringify(valor);
            } else {
                throw new BadRequestException('Campo no editable: ' + campo);
            }
        }
        return datos;
    }
}
