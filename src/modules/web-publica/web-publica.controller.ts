import { BadRequestException, Body, Controller, Get, Header, NotFoundException, Param, Post, Query, StreamableFile } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Public } from '../../auth/decorators/public.decorator.js';
import { DocumentosService } from '../documentos/documentos.service.js';
import { CajaAnticiposPdfService } from '../documentos/caja/caja-anticipos-pdf.service.js';
import { PublicacionesWebService } from './publicaciones-web.service.js';

const precioArticulo = 'COALESCE(NULLIF(p.precio_online, 0), NULLIF(p.precio_contado, 0))';
const columnasArticulo = `
    a.slug, a.nombre_articulo nombre, a.descripcion_corta descripcion, a.modelo, m.nombre marca,
    ${precioArticulo} precio,
    CASE WHEN p.precio_online > 0 AND p.precio_contado > p.precio_online THEN p.precio_contado END precio_anterior,
    (SELECT f.url FROM fotos_articulos f WHERE f.articulo_id = a.id ORDER BY f.isPrincipal DESC, f.id LIMIT 1) imagen
`;
const relacionesArticulo = `
    LEFT JOIN marcas m ON m.id = a.marca_id
    LEFT JOIN precio_articulos p ON p.id = (
        SELECT pa.id FROM precio_articulos pa WHERE pa.articulo_id = a.id AND pa.estado = 1 ORDER BY pa.id DESC LIMIT 1
    )
`;

@Public()
@Controller('web')
export class WebPublicaController {
    constructor(
        private readonly db: DataSource,
        private readonly documentos: DocumentosService,
        private readonly anticipos: CajaAnticiposPdfService,
        private readonly publicaciones: PublicacionesWebService,
    ) {}

    @Get('banners_activos')
    async banners() {
        const data = await this.db.query(`
            SELECT id, pre_titulo, pre_precio, detalle, sub_title_1, sub_title_2,
                   sub_precio, btn, btn_titulo, img_back, img, ruta, color
            FROM web_banners WHERE estado = '1' ORDER BY id
        `);
        return { ok: true, data };
    }

    @Get('home')
    async home() {
        return { banners: (await this.banners()).data };
    }

    @Get('top20')
    async top20() {
        const data = await this.db.query(`
            SELECT ${columnasArticulo}
            FROM (SELECT articulo_id, MIN(id) orden FROM web_top20_articulos GROUP BY articulo_id) top
            JOIN articulos a ON a.id = top.articulo_id
            ${relacionesArticulo}
            WHERE a.is_online = 1 AND a.slug IS NOT NULL AND a.slug <> ''
            ORDER BY top.orden LIMIT 20
        `);
        return { data };
    }

    @Get('articulos/:slug')
    async articulo(@Param('slug') slug: string) {
        const [data] = await this.db.query(`
            SELECT ${columnasArticulo}
            FROM articulos a ${relacionesArticulo}
            WHERE a.slug = ? AND a.is_online = 1 LIMIT 1
        `, [slug]);
        if (!data) throw new NotFoundException('No se encontró el artículo.');
        return { data };
    }

    @Get('articulos')
    async catalogo(@Query() query: Record<string, unknown>) {
        const { familia, subcategoria } = await this.categoriaCatalogo(query.familia, query.subcategoria);
        const condiciones = ["a.is_online = 1", "a.slug IS NOT NULL", "a.slug <> ''"];
        const parametros: Array<string | number> = [];
        if (subcategoria) {
            condiciones.push('a.sub_familia_articulo_id = ?');
            parametros.push(subcategoria.id);
        } else if (familia) {
            condiciones.push('sf.familia_articulo_id = ?');
            parametros.push(familia.id);
        }

        const buscar = typeof query.buscar === 'string' ? query.buscar.trim().slice(0, 100) : '';
        if (buscar) {
            const termino = '%' + buscar.replace(/[!%_]/g, '!$&') + '%';
            condiciones.push("(a.nombre_articulo LIKE ? ESCAPE '!' OR a.modelo LIKE ? ESCAPE '!' OR m.nombre LIKE ? ESCAPE '!')");
            parametros.push(termino, termino, termino);
        }
        for (const [valor, operador] of [[query.desde, '>='], [query.hasta, '<=']]) {
            if (valor === undefined || valor === '') continue;
            if (typeof valor !== 'string' || !/^\d{1,9}(\.\d{1,2})?$/.test(valor)) {
                throw new BadRequestException('El precio debe ser un importe válido en lempiras.');
            }
            condiciones.push(`${precioArticulo} ${operador} ?`);
            parametros.push(Number(valor));
        }
        if (query.desde && query.hasta && Number(query.desde) > Number(query.hasta)) {
            throw new BadRequestException('El precio mínimo debe ser menor o igual al máximo.');
        }

        const from = `FROM articulos a
            LEFT JOIN sub_familia_articulos sf ON sf.id = a.sub_familia_articulo_id
            ${relacionesArticulo} WHERE ${condiciones.join(' AND ')}`;
        const marcas = Array.from(new Set((Array.isArray(query.marca) ? query.marca : [query.marca])
            .filter((id): id is string => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id)))).slice(0, 30);
        const filtroMarca = marcas.length ? ` AND a.marca_id IN (${marcas.map(() => '?').join(', ')})` : '';
        const filtros = [...parametros, ...marcas];
        const orden = query.orden === 'precio-asc' ? 'precio IS NULL, precio ASC, a.id DESC'
            : query.orden === 'precio-desc' ? 'precio IS NULL, precio DESC, a.id DESC'
            : query.orden === 'nombre' ? 'a.nombre_articulo ASC, a.id DESC' : 'a.id DESC';
        const solicitada = typeof query.pagina === 'string' && /^\d{1,8}$/.test(query.pagina) ? Number(query.pagina) : 1;
        const limite = 18;
        const [[conteo], opciones] = await Promise.all([
            this.db.query(`SELECT COUNT(*) total ${from}${filtroMarca}`, filtros),
            this.db.query(`
                SELECT CAST(m.id AS CHAR) id, m.nombre, COUNT(*) cantidad
                ${from} AND m.id IS NOT NULL AND TRIM(m.nombre) <> ''
                GROUP BY m.id, m.nombre ORDER BY m.nombre, m.id
            `, parametros),
        ]);
        const total = Number(conteo.total);
        const paginas = Math.max(1, Math.ceil(total / limite));
        const pagina = Math.max(1, Math.min(paginas, solicitada));
        const data = await this.db.query(`
            SELECT ${columnasArticulo}
            ${from}${filtroMarca} ORDER BY ${orden} LIMIT ? OFFSET ?
        `, [...filtros, limite, (pagina - 1) * limite]);
        return { data, total, pagina, paginas, marcas: opciones, familia, subcategoria };
    }

    private async categoriaCatalogo(codigo: unknown, subcodigo: unknown) {
        if (codigo === undefined && subcodigo === undefined) return { familia: null, subcategoria: null };
        const codigoValido = (valor: unknown): valor is string => typeof valor === 'string' && /^\d{1,10}$/.test(valor);
        if (!codigoValido(codigo) || (subcodigo !== undefined && !codigoValido(subcodigo))) {
            throw new NotFoundException('No se encontró la categoría.');
        }
        const [familia] = await this.db.query(
            'SELECT id, codigo, nombre FROM familia_articulos WHERE is_online = 1 AND codigo = ? LIMIT 1', [codigo],
        );
        if (familia && subcodigo === undefined) return { familia, subcategoria: null };
        if (!familia && subcodigo !== undefined) throw new NotFoundException('No se encontró la categoría.');
        const [sub] = await this.db.query(`
            SELECT sf.id, sf.codigo, sf.nombre, f.id familiaId, f.codigo familiaCodigo, f.nombre familiaNombre
            FROM sub_familia_articulos sf JOIN familia_articulos f ON f.id = sf.familia_articulo_id
            WHERE sf.is_online = 1 AND f.is_online = 1 AND sf.codigo = ?
            ${familia ? 'AND f.id = ?' : ''} LIMIT 1
        `, familia ? [subcodigo, familia.id] : [codigo]);
        if (!sub) throw new NotFoundException('No se encontró la categoría.');
        return {
            familia: { id: sub.familiaId, codigo: sub.familiaCodigo, nombre: sub.familiaNombre },
            subcategoria: { id: sub.id, codigo: sub.codigo, nombre: sub.nombre },
        };
    }

    @Get('publicaciones')
    listarPublicaciones(@Query() query: Record<string, unknown>) {
        return this.publicaciones.listar(true, query);
    }

    @Get('publicaciones/:slug')
    consultarPublicacion(@Param('slug') slug: string) {
        return this.publicaciones.consultar(slug, true);
    }

    @Post('publicaciones/:slug/comentarios')
    comentar(@Param('slug') slug: string, @Body() body: Record<string, unknown>) {
        return this.publicaciones.comentar(slug, body ?? {});
    }

    @Get('categorias')
    async categorias() {
        const [familias, subfamilias] = await Promise.all([
            this.db.query<{ id: number; nombre: string; codigo: number; img: string | null }[]>('SELECT id, nombre, codigo, img FROM familia_articulos WHERE is_online = 1 ORDER BY nombre'),
            this.db.query('SELECT id, nombre, codigo, img, familia_articulo_id FROM sub_familia_articulos WHERE is_online = 1 ORDER BY nombre'),
        ]);
        const grupos = new Map<string, unknown[]>();
        for (const item of subfamilias) {
            const key = String(item.familia_articulo_id);
            const grupo = grupos.get(key) ?? [];
            grupo.push(item);
            grupos.set(key, grupo);
        }
        return { ok: true, data: familias.map(familia => ({
            ...familia, subcategorias: grupos.get(String(familia.id)) ?? [],
        })) };
    }

    private async reciboQr(token: string) {
        if (!/^[A-Za-z0-9_-]{15}$/.test(token)) throw new NotFoundException('No se encontró el recibo.');
        const [doc] = await this.db.query(`
            SELECT d.id, d.referencia, d.detalle, d.tipo, hc.tipo_documento
            FROM verificacion_documentos d
            JOIN recibos r ON r.codigo = d.referencia
            JOIN historial_cajas hc ON hc.recibo_id = r.id
            WHERE d.token = ? AND BINARY d.token = ? AND hc.tipo_documento IN (2, 5) AND hc.tipo = 0 AND hc.cajas_id = r.caja_id
              AND LOWER(d.url_verificacion) LIKE '%recibo=%'
            LIMIT 1
        `, [token, token]);
        if (!doc) throw new NotFoundException('No se encontró el recibo.');
        return doc;
    }

    @Get('qr/:token')
    @Header('Cache-Control', 'no-store')
    async validarQr(@Param('token') token: string) {
        const doc = await this.reciboQr(token);
        await this.db.query(
            'UPDATE verificacion_documentos SET cant_verificado = COALESCE(cant_verificado, 0) + 1 WHERE id = ?',
            [doc.id],
        );
        return { referencia: doc.referencia, detalle: doc.detalle, tipo: doc.tipo };
    }

    @Get('qr/:token/pdf')
    @Header('Cache-Control', 'no-store')
    async descargarQr(@Param('token') token: string) {
        const doc = await this.reciboQr(token);
        const pdf = Number(doc.tipo_documento) === 5
            ? await this.anticipos.generar(doc.referencia)
            : await this.documentos.generarRecibo(doc.referencia);
        return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline' });
    }
}
