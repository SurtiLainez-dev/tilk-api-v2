import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { DataSource } from 'typeorm';
import { WebPublicacionesEntity } from '../../database/entities/web-publicaciones.entity.js';
import { SpacesService } from '../spaces/spaces.service.js';
import { WebPublicacionExtras } from '../../database/entities/web-publicacion-extras.entity.js';
import { BlogExtrasService } from './blog-extras.service.js';

const tipos = ['NOTICIA', 'PROMOCION', 'INFORMATIVO', 'EVENTO'] as const;
const estados = ['BORRADOR', 'PUBLICADO', 'OCULTO'] as const;
const prefijoPortada = 'web/publicaciones/';
const visible = "p.estado = 'PUBLICADO' AND (p.fecha_publicacion IS NULL OR p.fecha_publicacion <= NOW())";

function limpiarContenido(html: string) {
    return sanitizeHtml(html, {
        allowedTags: ['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'ol', 'ul', 'li', 'blockquote', 'a', 'hr'],
        allowedAttributes: { a: ['href', 'title'], p: ['style'], h2: ['style'], h3: ['style'], h4: ['style'], ol: ['start'] },
        allowedStyles: { '*': { 'text-align': [/^(left|center|right|justify)$/] } },
        allowedSchemes: ['https', 'http', 'mailto', 'tel'],
        allowProtocolRelative: false,
    });
}

@Injectable()
export class PublicacionesWebService {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService, private readonly extras: BlogExtrasService) {}

    private async portada(valor: string | null) {
        if (!valor) return null;
        if (valor.startsWith(prefijoPortada)) return this.spaces.generarUrlFirmada(valor, 1800);
        try {
            const url = new URL(valor);
            return url.protocol === 'https:' ? url.toString() : null;
        } catch {
            return null;
        }
    }

    private async presentar(publicacion: Partial<WebPublicacionesEntity>) {
        return {
            ...publicacion,
            imagen_portada: await this.portada(publicacion.imagen_portada ?? null),
            ...(typeof publicacion.contenido === 'string' ? { contenido: limpiarContenido(publicacion.contenido) } : {}),
        };
    }

    async listar(publico: boolean, query: Record<string, unknown>) {
        const entero = (valor: unknown, defecto: number, maximo: number) => {
            const numero = Number(valor);
            return Number.isSafeInteger(numero) && numero > 0 ? Math.min(numero, maximo) : defecto;
        };
        const page = entero(query.page, 1, 100000);
        const limite = entero(query.per_page, 12, 50);
        const qb = this.db.getRepository(WebPublicacionesEntity).createQueryBuilder('p');
        qb.select(['p.id', 'p.slug', 'p.titulo', 'p.resumen', 'p.imagen_portada', 'p.tipo', 'p.destacado', 'p.fecha_publicacion', 'p.created_at']);
        if (publico) qb.where(visible);
        else {
            qb.addSelect(['p.estado', 'p.lecturas', 'p.likes', 'p.dislikes', 'p.updated_at']);
            if (typeof query.tipo === 'string' && query.tipo) qb.andWhere('p.tipo = :tipo', { tipo: query.tipo });
            if (typeof query.estado === 'string' && query.estado) qb.andWhere('p.estado = :estado', { estado: query.estado });
            if (typeof query.search === 'string' && query.search.trim()) {
                qb.andWhere('(p.titulo LIKE :buscar OR p.resumen LIKE :buscar)', { buscar: '%' + query.search.trim().slice(0, 255) + '%' });
            }
        }
        qb.orderBy(publico ? 'COALESCE(p.fecha_publicacion, p.created_at)' : 'p.created_at', 'DESC').addOrderBy('p.id', 'DESC');
        const [items, total] = await qb.skip((page - 1) * limite).take(limite).getManyAndCount();
        return { ok: true, data: await Promise.all(items.map(item => this.presentar(item))), total, current_page: page, last_page: Math.max(1, Math.ceil(total / limite)) };
    }

    async consultar(slug: string, publico: boolean) {
        const qb = this.db.getRepository(WebPublicacionesEntity).createQueryBuilder('p').where('p.slug = :slug', { slug });
        if (publico) {
            qb.select(['p.id', 'p.slug', 'p.titulo', 'p.resumen', 'p.contenido', 'p.imagen_portada', 'p.tipo', 'p.destacado', 'p.fecha_publicacion', 'p.created_at']);
            qb.andWhere(visible);
        }
        const publicacion = await qb.getOne();
        if (!publicacion) throw new NotFoundException('No se encontró la publicación.');
        const { id, ...datos } = publicacion;
        return { ok: true, data: { ...await this.presentar(publico ? datos : publicacion), ...await this.extras.presentar(id, publico) } };
    }

    async comentar(slug: string, body: Record<string, unknown>) {
        return this.db.transaction(async manager => {
            const publicacion = await manager.getRepository(WebPublicacionesEntity).createQueryBuilder('p')
                .where('p.slug = :slug', { slug }).andWhere(visible).setLock('pessimistic_write').getOne();
            if (!publicacion) throw new NotFoundException('No se encontró la publicación.');
            const extras = await manager.getRepository(WebPublicacionExtras).findOneBy({ publicacion_id: publicacion.id });
            if (!extras?.comentarios_habilitados) throw new BadRequestException('Los comentarios están cerrados.');
            return this.extras.comentar(manager, publicacion.id, body);
        });
    }

    async comentarios(slug: string, moderacion?: { id: string; estado: unknown }) {
        const publicacion = await this.db.getRepository(WebPublicacionesEntity).findOneBy({ slug });
        if (!publicacion) throw new NotFoundException('No se encontró la publicación.');
        if (moderacion) return this.extras.moderar(publicacion.id, moderacion.id, moderacion.estado);
        return { data: await this.extras.comentarios(publicacion.id, false) };
    }

    async guardar(usuario: string | number, body: Record<string, unknown>, imagen?: Express.Multer.File, slug?: string, archivos: Express.Multer.File[] = []) {
        const titulo = typeof body.titulo === 'string' ? body.titulo.trim() : '';
        const resumen = typeof body.resumen === 'string' ? body.resumen.trim() : '';
        const tipo = tipos.find(valor => valor === body.tipo);
        const estado = estados.find(valor => valor === body.estado);
        if (!titulo || titulo.length > 255 || resumen.length > 2000 || !tipo || !estado
            || typeof body.contenido !== 'string' || body.contenido.length > 200_000) {
            throw new BadRequestException('Revisa el título, resumen, contenido y estado de la publicación.');
        }
        const contenido = limpiarContenido(body.contenido);
        if (!sanitizeHtml(contenido, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;|&#160;/gi, ' ').trim()) {
            throw new BadRequestException('Escribe el contenido de la publicación.');
        }
        const entrada = this.extras.validar(body.extras, archivos);
        const subidos: string[] = [];
        const retirados: string[] = [];
        let registro: WebPublicacionesEntity;
        try {
            registro = await this.db.transaction(async manager => {
                const repo = manager.getRepository(WebPublicacionesEntity);
                const existente = slug ? await repo.findOne({ where: { slug }, lock: { mode: 'pessimistic_write' } }) : null;
                if (slug && !existente) throw new NotFoundException('No se encontró la publicación.');
                let imagen_portada = body.eliminar_portada === '1' ? null : existente?.imagen_portada ?? null;
                if (imagen) {
                    const { buffer, mimetype } = imagen;
                    const cabecera = buffer.subarray(0, 12);
                    const jpeg = mimetype === 'image/jpeg' && cabecera.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
                    const png = mimetype === 'image/png' && cabecera.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
                    const webp = mimetype === 'image/webp' && cabecera.toString('ascii', 0, 4) === 'RIFF' && cabecera.toString('ascii', 8, 12) === 'WEBP';
                    if (!jpeg && !png && !webp) throw new BadRequestException('La portada debe ser una imagen JPG, PNG o WebP.');
                    imagen_portada = prefijoPortada + randomUUID() + (jpeg ? '.jpg' : png ? '.png' : '.webp');
                    await this.spaces.getCliente().send(new PutObjectCommand({
                        Bucket: this.spaces.getBucket(), Key: imagen_portada, Body: buffer, ContentType: mimetype, ACL: 'private',
                    }));
                    subidos.push(imagen_portada);
                }

                const ahora = new Date();
                const base = titulo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 215);
                const guardada = await repo.save(repo.create({
                    ...existente, titulo, resumen: resumen || null, contenido, imagen_portada, tipo, estado,
                    destacado: body.destacado === '1' ? 1 : 0,
                    slug: existente?.slug ?? `${base || 'publicacion'}-${randomUUID()}`,
                    autor_id: existente?.autor_id ?? String(usuario),
                    fecha_publicacion: existente?.fecha_publicacion ?? (estado === 'PUBLICADO' ? ahora : null),
                    created_at: existente?.created_at ?? ahora, updated_at: ahora,
                }));
                if (entrada) {
                    const extrasRepo = manager.getRepository(WebPublicacionExtras);
                    const anterior = await extrasRepo.findOneBy({ publicacion_id: guardada.id });
                    const recursos = await this.extras.preparar(entrada, archivos, anterior, subidos);
                    await extrasRepo.save({
                        publicacion_id: guardada.id, recursos, productos: entrada.productos,
                        ubicacion: entrada.ubicacion, comentarios_habilitados: entrada.comentarios_habilitados ? 1 : 0,
                    });
                    const conservados = new Set(recursos.map(recurso => recurso.key));
                    retirados.push(...(anterior?.recursos ?? []).filter(recurso => !conservados.has(recurso.key)).map(recurso => recurso.key));
                }
                return guardada;
            });
        } catch (error) {
            await this.extras.eliminarObjetos(subidos);
            throw error;
        }
        await this.extras.eliminarObjetos(retirados);
        return this.consultar(registro.slug, false);
    }
}
