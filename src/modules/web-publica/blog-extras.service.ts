import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { WebPublicacionExtras, type RecursoPublicacion, type UbicacionPublicacion } from '../../database/entities/web-publicacion-extras.entity.js';
import { WebPublicacionComentarios } from '../../database/entities/web-publicacion-comentarios.entity.js';
import { SpacesService } from '../spaces/spaces.service.js';

const prefijo = 'web/publicaciones/recursos/';

interface RecursoEntrada {
    id?: string;
    indice?: number;
    titulo: string;
}

interface ExtrasEntrada {
    recursos: RecursoEntrada[];
    productos: string[];
    ubicacion: UbicacionPublicacion | null;
    comentarios_habilitados: boolean;
}

@Injectable()
export class BlogExtrasService {
    private readonly logger = new Logger(BlogExtrasService.name);

    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    validar(valor: unknown, archivos: Express.Multer.File[]): ExtrasEntrada | undefined {
        if (valor === undefined && archivos.length === 0) return;
        let entrada: Partial<ExtrasEntrada>;
        try {
            if (typeof valor !== 'string') throw new Error();
            entrada = JSON.parse(valor);
        } catch {
            throw new BadRequestException('Los recursos de la publicación no son válidos.');
        }
        if (!entrada || !Array.isArray(entrada.recursos) || entrada.recursos.length > 8
            || !Array.isArray(entrada.productos) || entrada.productos.length > 6
            || entrada.productos.some(slug => typeof slug !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(slug))
            || typeof entrada.comentarios_habilitados !== 'boolean') {
            throw new BadRequestException('Revisa los recursos y artículos relacionados.');
        }
        const indices = new Set<number>();
        const ids = new Set<string>();
        for (const recurso of entrada.recursos) {
            if (!recurso || typeof recurso.titulo !== 'string' || recurso.titulo.length > 160) {
                throw new BadRequestException('Revisa el título del recurso.');
            }
            if (recurso.id === undefined) {
                const i = recurso.indice;
                if (typeof i !== 'number' || !Number.isInteger(i) || !archivos[i] || indices.has(i)) {
                    throw new BadRequestException('Los archivos adjuntos no coinciden con los recursos.');
                }
                indices.add(i);
            } else {
                if (typeof recurso.id !== 'string' || !/^[\da-f-]{36}$/i.test(recurso.id) || ids.has(recurso.id)) {
                    throw new BadRequestException('Hay recursos repetidos o inválidos.');
                }
                ids.add(recurso.id);
            }
        }
        if (indices.size !== archivos.length) throw new BadRequestException('Hay archivos adjuntos sin referencia.');
        const ubicacion = entrada.ubicacion;
        if (ubicacion != null && (
            typeof ubicacion.nombre !== 'string' || ubicacion.nombre.length > 160
            || !Number.isFinite(ubicacion.latitud) || Math.abs(ubicacion.latitud) > 90
            || !Number.isFinite(ubicacion.longitud) || Math.abs(ubicacion.longitud) > 180
        )) throw new BadRequestException('Revisa la latitud y longitud del pin.');
        return {
            recursos: entrada.recursos, productos: [...new Set(entrada.productos)],
            ubicacion: ubicacion ?? null, comentarios_habilitados: entrada.comentarios_habilitados,
        };
    }

    async preparar(entrada: ExtrasEntrada, archivos: Express.Multer.File[], existente: WebPublicacionExtras | null, subidos: string[]) {
        const recursos: RecursoPublicacion[] = [];
        for (const item of entrada.recursos) {
            if (item.id !== undefined) {
                const actual = existente?.recursos.find(recurso => recurso.id === item.id);
                if (!actual) throw new ConflictException('Los recursos cambiaron. Recarga la publicación.');
                recursos.push({ ...actual, titulo: item.titulo.trim() });
                continue;
            }

            const archivo = archivos[item.indice!];
            if (archivo.size > 4 * 1024 * 1024) throw new BadRequestException('Cada recurso puede pesar hasta 4 MB.');
            const { buffer, mimetype } = archivo;
            const jpg = mimetype === 'image/jpeg' && buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
            const png = mimetype === 'image/png' && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
            const webp = mimetype === 'image/webp' && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
            const pdf = mimetype === 'application/pdf' && buffer.toString('ascii', 0, 5) === '%PDF-';
            if (!jpg && !png && !webp && !pdf) throw new BadRequestException('Solo se admiten imágenes JPG, PNG, WebP y documentos PDF.');
            const id = randomUUID();
            const key = prefijo + id + (pdf ? '.pdf' : jpg ? '.jpg' : png ? '.png' : '.webp');
            await this.spaces.getCliente().send(new PutObjectCommand({
                Bucket: this.spaces.getBucket(), Key: key, Body: buffer, ContentType: mimetype, ACL: 'private',
                ContentDisposition: pdf ? 'attachment' : 'inline',
            }));
            subidos.push(key);
            recursos.push({
                id, key, tipo: pdf ? 'pdf' : 'foto', nombre: archivo.originalname.slice(0, 255),
                titulo: item.titulo.trim(), bytes: archivo.size,
            });
        }
        return recursos;
    }

    async eliminarObjetos(keys: string[]) {
        for (const key of keys) {
            try {
                await this.spaces.getCliente().send(new DeleteObjectCommand({ Bucket: this.spaces.getBucket(), Key: key }));
            } catch {
                this.logger.warn('No se pudo limpiar un objeto del blog.');
            }
        }
    }

    async presentar(id: string, publico: boolean) {
        const extras = await this.db.getRepository(WebPublicacionExtras).findOneBy({ publicacion_id: id });
        const recursos = await Promise.all((extras?.recursos ?? []).map(async ({ key, ...recurso }) => ({
            ...recurso, url: await this.spaces.generarUrlFirmada(key, 1800, recurso.tipo === 'pdf' ? 'attachment' : 'inline'),
        })));
        const slugs = extras?.productos ?? [];
        const filas = slugs.length ? await this.db.query<Array<{ slug: string; nombre: string; imagen: string | null }>>(`
            SELECT a.slug, a.nombre_articulo nombre,
                   (SELECT f.url FROM fotos_articulos f WHERE f.articulo_id = a.id ORDER BY f.isPrincipal DESC, f.id LIMIT 1) imagen
            FROM articulos a WHERE a.is_online = 1 AND a.slug IN (${slugs.map(() => '?').join(',')})
        `, slugs) : [];
        const productos = new Map(filas.map(item => [item.slug, item]));
        const habilitados = Number(extras?.comentarios_habilitados) === 1;
        return {
            recursos, ubicacion: extras?.ubicacion ?? null, comentarios_habilitados: habilitados,
            productos: slugs.flatMap(slug => {
                const item = productos.get(slug);
                return item ? [item] : publico ? [] : [{ slug, nombre: slug, imagen: null }];
            }),
            ...(publico && habilitados ? { comentarios: await this.comentarios(id, true) } : {}),
        };
    }

    comentarios(id: string, publico: boolean) {
        const repo = this.db.getRepository(WebPublicacionComentarios);
        return repo.find({
            where: { publicacion_id: id, ...(publico ? { estado: 'APROBADO' as const } : {}) },
            select: publico ? { id: true, nombre: true, mensaje: true, created_at: true } : undefined,
            order: publico ? { id: 'DESC' } : { estado: 'ASC', id: 'DESC' },
            take: 100,
        });
    }

    async comentar(manager: EntityManager, id: string, body: Record<string, unknown>) {
        const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
        const mensaje = typeof body.mensaje === 'string' ? body.mensaje.trim() : '';
        if (!nombre || nombre.length > 80 || !mensaje || mensaje.length > 1500) {
            throw new BadRequestException('Escribe tu nombre y comentario.');
        }
        if (body.sitio) return { ok: true };
        const repo = manager.getRepository(WebPublicacionComentarios);
        const duplicado = await repo.findOneBy({ publicacion_id: id, nombre, mensaje });
        if (!duplicado) {
            const pendientes = await repo.countBy({ publicacion_id: id, estado: 'PENDIENTE' });
            if (pendientes >= 100) throw new ConflictException('Esta publicación tiene comentarios pendientes de revisión.');
            await repo.insert({ publicacion_id: id, nombre, mensaje, estado: 'PENDIENTE' });
        }
        return { ok: true };
    }

    async moderar(id: string, comentario: string, estado: unknown) {
        if (estado !== 'APROBADO' && estado !== 'OCULTO') throw new BadRequestException('Estado de comentario inválido.');
        const resultado = await this.db.getRepository(WebPublicacionComentarios).update({ publicacion_id: id, id: comentario }, { estado });
        if (!resultado.affected) throw new NotFoundException('No se encontró el comentario.');
        return { ok: true };
    }
}
