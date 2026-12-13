import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { DataSource, EntityManager } from 'typeorm';
import { SpacesService } from '../spaces/spaces.service.js';

type Archivo = { buffer: Buffer; originalname: string; size: number };
type Contexto = { tipo: string; id: string };

@Injectable()
export class TkContenidoService {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    async permisos(usuario: number) {
        const [fila] = await this.db.query(
            'SELECT tipo_usuario_id, colaborador_id, cliente_id, estado FROM users WHERE id=?', [usuario],
        );
        const activo = Number(fila?.estado) === 1 && fila.cliente_id == null;
        const esAdmin = activo && Number(fila.tipo_usuario_id) === 1;
        return { es_admin: esAdmin, es_equipo: activo && (esAdmin || fila.colaborador_id != null) };
    }

    private async acceso(usuario: number, admin = false) {
        const permisos = await this.permisos(usuario);
        if (admin ? !permisos.es_admin : !permisos.es_equipo) throw new ForbiddenException('No tienes permiso para esta sección de TK.');
    }

    private tipo(valor: string) {
        if (valor !== 'FORO' && valor !== 'MANUAL') throw new BadRequestException('Sección inválida.');
        return valor;
    }

    private id(valor: unknown) {
        if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor)) throw new BadRequestException('Identificador inválido.');
        return valor;
    }

    private ids(valor: unknown, maximo: number): string[] {
        if (valor == null) return [];
        if (!Array.isArray(valor) || valor.length > maximo) throw new BadRequestException('La selección supera el límite permitido.');
        return [...new Set(valor.map(id => this.id(id)))];
    }

    private texto(valor: unknown, maximo: number) {
        if (typeof valor !== 'string' || !valor.trim() || valor.trim().length > maximo) {
            throw new BadRequestException('Completa el contenido dentro del límite indicado.');
        }
        return valor.trim();
    }

    private html(valor: unknown) {
        const html = sanitizeHtml(this.texto(valor, 40_000), {
            allowedTags: ['p','br','strong','b','em','i','u','s','blockquote','ul','ol','li','h2','h3','h4','hr','pre','code','img'],
            allowedAttributes: { img: ['src','alt'] },
            allowedSchemesByTag: { img: ['tk-archivo'] },
            allowProtocolRelative: false,
            exclusiveFilter: node => node.tag === 'img' && !/^tk-archivo:[1-9]\d{0,19}$/.test(node.attribs.src ?? ''),
        });
        if (!sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).trim() && !html.includes('<img ')) {
            throw new BadRequestException('Escribe instrucciones o agrega una imagen.');
        }
        return html;
    }

    private audienciaSql = `((c.tipo='MANUAL' AND c.visibilidad='PUBLICO') OR c.autor_id=? OR EXISTS (
        SELECT 1 FROM t_k_contenido_accesos a WHERE a.contenido_id=c.id AND
        ((a.tipo='USUARIO' AND a.destino_id=?) OR (c.tipo='FORO' AND a.tipo='GRUPO' AND EXISTS (
            SELECT 1 FROM t_k_task_grupo_users gu WHERE gu.t_k_task_grupo_id=a.destino_id AND gu.user_id=?
        )))
    ))`;

    async listar(usuario: number, tipo: string, antes?: string, busqueda?: string) {
        await this.acceso(usuario);
        const cursor = antes == null ? null : this.id(antes);
        const texto = typeof busqueda === 'string' ? busqueda.trim().slice(0, 160) : '';
        const filtro = texto ? '%' + texto.replace(/[!%_]/g, '!$&') + '%' : null;
        return this.db.query(`SELECT CAST(c.id AS CHAR) id,c.titulo,c.visibilidad,c.created_at,u.usuario autor
            FROM t_k_contenido c LEFT JOIN users u ON u.id=c.autor_id
            WHERE c.tipo=? AND (? IS NULL OR c.id<?) AND (? IS NULL OR c.titulo LIKE ? ESCAPE '!')
            AND ${this.audienciaSql} ORDER BY c.id DESC LIMIT 30`,
            [this.tipo(tipo),cursor,cursor,filtro,filtro,usuario,usuario,usuario]);
    }

    private async obtener(db: EntityManager, usuario: number, tipo: string, id: string) {
        const [entrada] = await db.query(`SELECT CAST(c.id AS CHAR) id,c.titulo,c.contenido,c.visibilidad,c.created_at,CAST(c.autor_id AS CHAR) autor_id,u.usuario autor
            FROM t_k_contenido c LEFT JOIN users u ON u.id=c.autor_id
            WHERE c.tipo=? AND c.id=? AND ${this.audienciaSql}`, [this.tipo(tipo),this.id(id),usuario,usuario,usuario]);
        if (!entrada) throw new NotFoundException('Publicación no encontrada.');
        return entrada;
    }

    async directorio(usuario: number, busqueda: unknown, grupos: boolean, contexto?: Contexto) {
        await this.acceso(usuario, !contexto);
        const q = typeof busqueda === 'string' ? busqueda.trim().slice(0, 70) : '';
        if (q.length < 2) return [];
        const filtro = '%' + q.replace(/[!%_]/g, '!$&') + '%';
        if (grupos && !contexto) {
            return this.db.query(`SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_grupos WHERE nombre LIKE ? ESCAPE '!' ORDER BY nombre LIMIT 25`, [filtro]);
        }
        if (contexto) {
            await this.obtener(this.db.manager,usuario,contexto.tipo,contexto.id);
            return this.db.query(`SELECT CAST(u.id AS CHAR) id,u.usuario nombre FROM users u JOIN t_k_contenido c ON c.id=?
                WHERE u.estado=1 AND u.cliente_id IS NULL AND (u.tipo_usuario_id=1 OR u.colaborador_id IS NOT NULL)
                AND u.usuario LIKE ? ESCAPE '!' AND ((c.tipo='MANUAL' AND c.visibilidad='PUBLICO') OR c.autor_id=u.id OR EXISTS (
                    SELECT 1 FROM t_k_contenido_accesos a WHERE a.contenido_id=c.id AND
                    ((a.tipo='USUARIO' AND a.destino_id=u.id) OR (a.tipo='GRUPO' AND c.tipo='FORO' AND EXISTS (
                        SELECT 1 FROM t_k_task_grupo_users gu WHERE gu.t_k_task_grupo_id=a.destino_id AND gu.user_id=u.id
                    )))
                )) ORDER BY u.usuario LIMIT 25`, [contexto.id,filtro]);
        }
        return this.db.query(`SELECT CAST(id AS CHAR) id,usuario nombre FROM users
            WHERE estado=1 AND cliente_id IS NULL AND (tipo_usuario_id=1 OR colaborador_id IS NOT NULL)
            AND usuario LIKE ? ESCAPE '!' ORDER BY usuario LIMIT 25`, [filtro]);
    }

    async publicar(usuario: number, clase: string, body: {
        titulo?: unknown; usuarios?: unknown; grupos?: unknown; visibilidad?: unknown;
        paginas?: { titulo?: unknown; cuerpo?: unknown; diapositiva?: unknown; archivos?: unknown }[];
    }) {
        await this.acceso(usuario, true);
        const tipo = this.tipo(clase);
        const titulo = this.texto(body?.titulo,160);
        const visibilidad = body?.visibilidad ?? 'PRIVADO';
        if (visibilidad !== 'PRIVADO' && (tipo !== 'MANUAL' || visibilidad !== 'PUBLICO')) {
            throw new BadRequestException('Visibilidad inválida para la publicación.');
        }
        const usuarios = visibilidad === 'PUBLICO' ? [] : this.ids(body?.usuarios,100);
        const grupos = this.ids(body?.grupos,30);
        if ((visibilidad === 'PRIVADO' && !usuarios.length && !grupos.length) || (tipo === 'MANUAL' && grupos.length)) {
            throw new BadRequestException('Selecciona los destinatarios permitidos para la publicación.');
        }
        if (!Array.isArray(body?.paginas) || !body.paginas.length || body.paginas.length > (tipo === 'FORO' ? 1 : 30)) {
            throw new BadRequestException('Cantidad de páginas inválida.');
        }
        const paginas = body.paginas.map(p => ({
            titulo: this.texto(p?.titulo ?? titulo,160), cuerpo: this.html(p?.cuerpo),
            diapositiva: tipo === 'MANUAL' && p?.diapositiva === true, archivos: this.ids(p?.archivos,20),
        }));
        return this.db.transaction(async db => {
            if (usuarios.length) {
                const activos = await db.query(`SELECT id FROM users WHERE id IN (?) AND estado=1
                    AND cliente_id IS NULL AND (tipo_usuario_id=1 OR colaborador_id IS NOT NULL)`, [usuarios]);
                if (activos.length !== usuarios.length) throw new BadRequestException('Hay destinatarios inválidos.');
            }
            if (grupos.length) {
                const disponibles = await db.query('SELECT id FROM t_k_task_grupos WHERE id IN (?)', [grupos]);
                if (disponibles.length !== grupos.length) throw new BadRequestException('Hay grupos inválidos.');
            }
            await db.query('INSERT INTO t_k_contenido (tipo,autor_id,titulo,contenido,visibilidad) VALUES (?,?,?,?,?)',
                [tipo,usuario,titulo,'',visibilidad]);
            const [{id}] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            const accesos = [...usuarios.map(u => [id,'USUARIO',u]), ...grupos.map(g => [id,'GRUPO',g])];
            if (accesos.length) {
                await db.query('INSERT INTO t_k_contenido_accesos (contenido_id,tipo,destino_id) VALUES ?', [accesos]);
            }
            for (const [orden,pagina] of paginas.entries()) {
                await db.query('INSERT INTO t_k_contenido_paginas (contenido_id,orden,titulo,cuerpo,diapositiva) VALUES (?,?,?,?,?)',
                    [id,orden+1,pagina.titulo,pagina.cuerpo,pagina.diapositiva]);
                const [fila] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
                await this.vincular(db,usuario,pagina.archivos,'pagina_id',fila.id,pagina.cuerpo);
            }
            return { id };
        });
    }

    async agregarPaginas(usuario: number, id: string, body: { paginas?: { titulo?: unknown; cuerpo?: unknown; diapositiva?: unknown; archivos?: unknown }[] }) {
        await this.acceso(usuario, true);
        if (!Array.isArray(body?.paginas) || !body.paginas.length || body.paginas.length > 30) {
            throw new BadRequestException('Agrega de una a treinta páginas.');
        }
        const paginas = body.paginas.map(p => ({
            titulo: this.texto(p?.titulo,160), cuerpo: this.html(p?.cuerpo),
            diapositiva: p?.diapositiva === true, archivos: this.ids(p?.archivos,20),
        }));
        return this.db.transaction(async db => {
            const [manual] = await db.query("SELECT id FROM t_k_contenido WHERE id=? AND tipo='MANUAL' AND autor_id=? FOR UPDATE",[this.id(id),usuario]);
            if (!manual) throw new NotFoundException('Manual no encontrado para edición.');
            const [ultimo] = await db.query('SELECT COALESCE(MAX(orden),0) orden FROM t_k_contenido_paginas WHERE contenido_id=?',[id]);
            let orden = Number(ultimo.orden);
            if (orden + paginas.length > 100) throw new BadRequestException('Cada manual admite hasta cien páginas.');
            for (const pagina of paginas) {
                await db.query('INSERT INTO t_k_contenido_paginas (contenido_id,orden,titulo,cuerpo,diapositiva) VALUES (?,?,?,?,?)',
                    [id,++orden,pagina.titulo,pagina.cuerpo,pagina.diapositiva]);
                const [fila] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
                await this.vincular(db,usuario,pagina.archivos,'pagina_id',fila.id,pagina.cuerpo);
            }
            return { id };
        });
    }

    async detalle(usuario: number, tipo: string, id: string, despues?: string) {
        await this.acceso(usuario);
        const entrada = await this.obtener(this.db.manager,usuario,tipo,id);
        const respuestas = await this.db.query(`SELECT CAST(r.id AS CHAR) id,r.mensaje,r.created_at,u.usuario autor
            FROM t_k_foro_respuestas r LEFT JOIN users u ON u.id=r.autor_id
            WHERE r.contenido_id=? AND r.id>? ORDER BY r.id LIMIT 50`,[id,despues == null ? '0' : this.id(despues)]);
        if (despues) return { ...entrada, respuestas: await this.conArchivos(respuestas,'respuesta_id') };
        const paginas = await this.db.query(`SELECT CAST(id AS CHAR) id,titulo,cuerpo,orden,diapositiva
            FROM t_k_contenido_paginas WHERE contenido_id=? ORDER BY orden`, [id]);
        const [p,r] = await Promise.all([this.conArchivos(paginas,'pagina_id'),this.conArchivos(respuestas,'respuesta_id')]);
        return { ...entrada, paginas: p, respuestas: r, puede_ampliar: tipo === 'MANUAL' && entrada.autor_id === String(usuario) };
    }

    private async conArchivos(filas: {id: string}[], campo: 'pagina_id' | 'respuesta_id') {
        if (!filas.length) return [];
        const archivos = await this.db.query(`SELECT CAST(id AS CHAR) id,CAST(${campo} AS CHAR) padre,nombre,mime,bytes
            FROM t_k_contenido_archivos WHERE ${campo} IN (?) ORDER BY id`,[filas.map(f => f.id)]);
        return filas.map(f => ({ ...f, archivos: archivos.filter((a: {padre: string}) => a.padre === f.id) }));
    }

    async responder(usuario: number, tipo: string, id: string, body: { mensaje?: unknown; archivos?: unknown; menciones?: unknown }) {
        await this.acceso(usuario);
        const mensaje = this.texto(body?.mensaje,4000);
        const archivos = this.ids(body?.archivos,10);
        const menciones = this.ids(body?.menciones,15);
        return this.db.transaction(async db => {
            const entrada = await this.obtener(db,usuario,tipo,id);
            await db.query('INSERT INTO t_k_foro_respuestas (contenido_id,autor_id,mensaje) VALUES (?,?,?)',[id,usuario,mensaje]);
            const [respuesta] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            await this.vincular(db,usuario,archivos,'respuesta_id',respuesta.id);
            for (const mencionado of menciones) {
                const [activo] = await db.query(`SELECT id FROM users WHERE id=? AND estado=1 AND cliente_id IS NULL
                    AND (tipo_usuario_id=1 OR colaborador_id IS NOT NULL)`,[mencionado]);
                if (!activo) throw new BadRequestException('Hay menciones inválidas.');
                await this.obtener(db,Number(mencionado),tipo,id);
                await db.query('INSERT INTO t_k_contenido_menciones (respuesta_id,user_id) VALUES (?,?)',[respuesta.id,mencionado]);
                if (mencionado === String(usuario)) continue;
                await db.query(`INSERT INTO tilk_notificaciones
                    (uuid,nombre,detalle_breve,user_crea_id,user_destino_id,ruta,abierta,created_at,updated_at)
                    VALUES (?,'Mención en TK',?,?,?,?,0,NOW(),NOW())`,
                    [randomUUID(),entrada.titulo,usuario,mencionado,`/apps/tk?contenido=${tipo}&publicacion=${id}`]);
            }
            return { id: respuesta.id };
        });
    }

    private async vincular(db: EntityManager, usuario: number, ids: string[], campo: 'pagina_id' | 'respuesta_id', padre: string, html = '') {
        const imagenes = [...html.matchAll(/src="tk-archivo:([1-9]\d{0,19})"/g)].map(m => m[1]);
        if (imagenes.some(id => !ids.includes(id))) throw new BadRequestException('La imagen no pertenece a la página.');
        if (!ids.length) return;
        const filas = await db.query(`SELECT CAST(id AS CHAR) id,mime FROM t_k_contenido_archivos
            WHERE id IN (?) AND autor_id=? AND pagina_id IS NULL AND respuesta_id IS NULL FOR UPDATE`,[ids,usuario]);
        if (filas.length !== ids.length || imagenes.some(id => !filas.some((f: { id: string; mime: string }) => f.id === id && f.mime.startsWith('image/')))) {
            throw new BadRequestException('Hay archivos inválidos o ya vinculados.');
        }
        await db.query(`UPDATE t_k_contenido_archivos SET ${campo}=? WHERE id IN (?)`,[padre,ids]);
    }

    async subir(usuario: number, archivo?: Archivo) {
        await this.acceso(usuario);
        if (!archivo?.buffer?.length || archivo.size > 8_000_000) throw new BadRequestException('Adjunta un archivo de hasta 8 MB.');
        const nombre = archivo.originalname.replace(/[\x00-\x1f\x7f\\/]/g,'_').slice(0,180);
        const cabecera = archivo.buffer.subarray(0,12);
        const hex = cabecera.toString('hex');
        const extension = nombre.split('.').pop()?.toLowerCase();
        const mime = hex.startsWith('89504e470d0a1a0a') ? 'image/png'
            : hex.startsWith('ffd8ff') ? 'image/jpeg'
            : cabecera.toString('ascii',0,4) === 'RIFF' && cabecera.toString('ascii',8,12) === 'WEBP' ? 'image/webp'
            : hex.startsWith('255044462d') && extension === 'pdf' ? 'application/pdf'
            : hex.startsWith('504b0304') && ['docx','xlsx','pptx','odt','ods','odp'].includes(extension ?? '') ? 'application/octet-stream' : null;
        if (!mime) throw new BadRequestException('Usa una imagen PNG, JPG o WebP, un PDF o un documento de Office.');
        const clave = 'tk/contenido/' + randomUUID();
        const cliente = this.spaces.getCliente();
        const Bucket = this.spaces.getBucket();
        await cliente.send(new PutObjectCommand({ Bucket,Key:clave,Body:archivo.buffer,ContentType:mime }));
        try {
            return await this.db.transaction(async db => {
                await db.query('INSERT INTO t_k_contenido_archivos (autor_id,clave,nombre,mime,bytes) VALUES (?,?,?,?,?)',
                    [usuario,clave,nombre,mime,archivo.size]);
                const [{id}] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
                return { id,nombre,mime,bytes:archivo.size };
            });
        } catch (error) {
            await cliente.send(new DeleteObjectCommand({ Bucket,Key:clave })).catch(() => {});
            throw error;
        }
    }

    async abrirArchivo(usuario: number, id: string) {
        await this.acceso(usuario);
        const [archivo] = await this.db.query(`SELECT a.clave,a.mime FROM t_k_contenido_archivos a
            LEFT JOIN t_k_contenido_paginas p ON p.id=a.pagina_id
            LEFT JOIN t_k_foro_respuestas r ON r.id=a.respuesta_id
            LEFT JOIN t_k_contenido c ON c.id=COALESCE(p.contenido_id,r.contenido_id)
            WHERE a.id=? AND ((c.id IS NULL AND a.autor_id=?) OR ${this.audienciaSql})`,[this.id(id),usuario,usuario,usuario,usuario]);
        if (!archivo) throw new NotFoundException('Archivo no encontrado.');
        return { url: await this.spaces.generarUrlFirmada(archivo.clave,120,archivo.mime.startsWith('image/') ? 'inline' : 'attachment') };
    }
}
