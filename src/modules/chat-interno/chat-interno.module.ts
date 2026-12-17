import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Module, Param, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { SpacesService } from '../spaces/spaces.service.js';

import { actualizarMensajeInterno, obtenerConversacionInterna, usuarioInterno as interno } from './chat-interno-mensajes.js';

function idValido(valor: unknown): string {
    if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor) || BigInt(valor) > 18446744073709551615n) {
        throw new BadRequestException('Identificador inválido.');
    }
    return valor;
}

@Controller('chat-interno')
class ChatInternoController {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    private async usuario(req: AuthenticatedRequest) {
        const id = String(req.user.id);
        const [usuario] = await this.db.query(`SELECT u.id FROM users u WHERE u.id=? AND ${interno}`, [id]);
        if (!usuario) throw new ForbiddenException();
        return id;
    }

    private async conversacion(id: string, usuario: string) {
        const [fila] = await this.db.query(
            'SELECT usuario_a_id, usuario_b_id FROM chat_conversaciones WHERE id=? AND ? IN (usuario_a_id, usuario_b_id)',
            [idValido(id), usuario],
        );
        if (!fila) throw new ForbiddenException();
        return fila;
    }

    @Get('usuarios')
    @Header('Cache-Control', 'no-store')
    async usuarios(@Req() req: AuthenticatedRequest, @Query('q') q = '', @Query('despues') despues?: string) {
        const usuario = await this.usuario(req);
        if (typeof q !== 'string') throw new BadRequestException();
        const filtro = '%' + q.trim().slice(0, 70).replace(/[!%_]/g, '!$&') + '%';
        return this.db.query(`SELECT CAST(u.id AS CHAR) id, u.usuario nombre,
            NULLIF(TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)), '') nombre_completo
            FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id
            WHERE ${interno} AND u.id<>? AND u.id>?
            AND (u.usuario LIKE ? ESCAPE '!' OR CONCAT_WS(' ', c.nombres, c.apellidos) LIKE ? ESCAPE '!')
            ORDER BY u.id LIMIT 50`, [usuario, despues ? idValido(despues) : '0', filtro, filtro]);
    }

    @Get('conversaciones')
    @Header('Cache-Control', 'no-store')
    async listar(@Req() req: AuthenticatedRequest) {
        const usuario = await this.usuario(req);
        return this.db.query(`SELECT c.id, u.usuario nombre,
            CAST(m.id AS CHAR) ultimo_id, IF(m.id IS NULL,NULL,COALESCE(m.contenido,'Foto')) ultimo,
            (SELECT COUNT(*) FROM chat_confirmaciones r JOIN chat_mensajes m ON m.id=r.mensaje_id
                WHERE r.usuario_id=? AND r.leido_at IS NULL AND m.conversacion_id=c.id) pendientes
            FROM chat_conversaciones c JOIN users u ON u.id=IF(c.usuario_a_id=?, c.usuario_b_id, c.usuario_a_id)
            LEFT JOIN chat_mensajes m ON m.id=(SELECT ultimo.id FROM chat_mensajes ultimo WHERE ultimo.conversacion_id=c.id ORDER BY ultimo.id DESC LIMIT 1)
            WHERE ? IN (c.usuario_a_id,c.usuario_b_id) ORDER BY c.ultima_actividad_at DESC,c.id DESC`, [usuario, usuario, usuario]);
    }

    @Post('conversaciones')
    async iniciar(@Req() req: AuthenticatedRequest, @Body() body: { usuario_id?: string }) {
        const usuario = await this.usuario(req);
        const destinatario = idValido(body?.usuario_id);
        if (usuario === destinatario) throw new BadRequestException('Selecciona otro usuario.');
        const [otro] = await this.db.query(`SELECT u.usuario nombre FROM users u WHERE u.id=? AND ${interno}`, [destinatario]);
        if (!otro) throw new ForbiddenException();
        const id = await obtenerConversacionInterna(this.db.manager, usuario, destinatario);
        return { id, nombre: otro.nombre };
    }

    @Get('conversaciones/:id/mensajes')
    @Header('Cache-Control', 'no-store')
    async historial(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('antes') antes?: string) {
        const usuario = await this.usuario(req);
        await this.conversacion(id, usuario);
        const cursor = antes ? idValido(antes) : null;
        const filas: Array<{ id: string; autor_id: string; contenido: string | null; created_at: Date;
            recibido_at: Date | null; leido_at: Date | null; clave_original: string | null }> = await this.db.query(`SELECT m.id,m.autor_id,m.contenido,m.created_at,r.recibido_at,r.leido_at,f.clave_original, CAST(original.id AS CHAR) respuesta_id,
            CAST(original.autor_id AS CHAR) respuesta_autor_id, LEFT(original.contenido,160) respuesta_texto
            FROM chat_mensajes m JOIN chat_confirmaciones r ON r.mensaje_id=m.id
            LEFT JOIN chat_respuestas cr ON cr.mensaje_id=m.id
            LEFT JOIN chat_mensajes original ON original.id=cr.original_id AND original.conversacion_id=m.conversacion_id
            LEFT JOIN chat_adjuntos a ON a.mensaje_id=m.id AND a.posicion=0
            LEFT JOIN tdrive_archivos f ON f.id=a.archivo_id AND f.estado='DISPONIBLE'
            WHERE m.conversacion_id=? AND (? IS NULL OR m.id<?) ORDER BY m.id DESC LIMIT 50`, [id, cursor, cursor]);
        const mensajes = await Promise.all(filas.reverse().map(async ({ clave_original, ...mensaje }) => ({
            ...mensaje, imagen: clave_original ? await this.spaces.generarUrlFirmada(clave_original) : null,
        })));
        return { usuario_id: usuario, mensajes };
    }

    @Post('conversaciones/:id/mensajes')
    @UseInterceptors(FileInterceptor('imagen', { limits: { fileSize: 8_000_000, files: 1, fields: 3, fieldSize: 20_000 } }))
    async enviar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { contenido?: string; envio_uuid?: string; respuesta_id?: string },
        @UploadedFile() archivo?: { buffer: Buffer; originalname: string }) {
        const usuario = await this.usuario(req);
        const chat = await this.conversacion(id, usuario);
        const destinatario = String(chat.usuario_a_id) === usuario ? chat.usuario_b_id : chat.usuario_a_id;
        const contenido = typeof body?.contenido === 'string' ? body.contenido.trim() || null : null;
        const uuid = body?.envio_uuid;
        if ((!contenido && !archivo) || (contenido?.length ?? 0) > 4000 || typeof uuid !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid)) {
            throw new BadRequestException('Mensaje o identificador de envío inválido.');
        }
        const [otro] = await this.db.query(`SELECT u.id FROM users u WHERE u.id=? AND ${interno}`, [destinatario]);
        if (!otro) throw new ForbiddenException();
        const respuesta = body?.respuesta_id == null ? null : idValido(body.respuesta_id);
        if (respuesta) {
            const [original] = await this.db.query('SELECT id FROM chat_mensajes WHERE id=? AND conversacion_id=?', [respuesta, id]);
            if (!original) throw new BadRequestException('El mensaje citado no pertenece a esta conversación.');
        }
        const imagen = archivo ? await this.subirImagen(archivo) : null;
        const guardado = await this.db.transaction(async manager => {
            await manager.query('SELECT id FROM chat_conversaciones WHERE id=? FOR UPDATE', [id]);
            const [previo] = await manager.query('SELECT id FROM chat_mensajes WHERE autor_id=? AND envio_uuid=?', [usuario, uuid]);
            await manager.query(`INSERT INTO chat_mensajes (conversacion_id,autor_id,envio_uuid,contenido) VALUES (?,?,?,?)
                ON DUPLICATE KEY UPDATE id=id`, [id, usuario, uuid, contenido]);
            const [mensaje] = await manager.query('SELECT id,conversacion_id,contenido FROM chat_mensajes WHERE autor_id=? AND envio_uuid=?', [usuario, uuid]);
            if (String(mensaje.conversacion_id) !== id || mensaje.contenido !== contenido) {
                throw new BadRequestException('El identificador pertenece a otro envío.');
            }
            if (!previo && respuesta) {
                await manager.query('INSERT INTO chat_respuestas (mensaje_id,original_id) VALUES (?,?)', [mensaje.id, respuesta]);
            }
            const [cita] = await manager.query('SELECT CAST(original_id AS CHAR) id FROM chat_respuestas WHERE mensaje_id=?', [mensaje.id]);
            if ((cita?.id ?? null) !== respuesta) throw new BadRequestException('El identificador pertenece a otra respuesta.');
            const [adjunto] = await manager.query(`SELECT f.clave_original, f.sha256 FROM chat_adjuntos a
                JOIN tdrive_archivos f ON f.id=a.archivo_id WHERE a.mensaje_id=? AND a.posicion=0`, [mensaje.id]);
            if (adjunto && (!imagen || !imagen.hash.equals(adjunto.sha256))) {
                throw new BadRequestException('El identificador pertenece a otro adjunto.');
            }
            if (imagen && !adjunto) {
                const drive = await manager.query(`INSERT INTO t_drives
                    (dir,nombre,user_id,estado,si_file,created_at,updated_at)
                    VALUES (?,?,?,'PRIVATE',1,NOW(),NOW())`, [imagen.clave, imagen.nombre, usuario]);
                const archivoDrive = await manager.query(`INSERT INTO tdrive_archivos
                    (t_drive_id,cargado_por_id,origen,estado,nombre_original,mime,bytes,sha256,bucket,clave_temporal,clave_original,carga_expira_at,listo_at)
                    VALUES (?,?,'CHAT','DISPONIBLE',?,?,?,?,?,?,?,NOW(6),NOW(6))`,
                    [drive.insertId, usuario, imagen.nombre, imagen.mime, imagen.bytes, imagen.hash, imagen.bucket, imagen.clave, imagen.clave]);
                await manager.query('INSERT INTO chat_adjuntos (mensaje_id,archivo_id,posicion) VALUES (?,?,0)', [mensaje.id, archivoDrive.insertId]);
            }
            await actualizarMensajeInterno(manager, id, String(mensaje.id), String(destinatario));
            return { id: String(mensaje.id), clave: adjunto?.clave_original ?? imagen?.clave };
        }).catch(async error => {
            if (imagen) await this.eliminarImagenTemporal(imagen);
            throw error;
        });
        if (imagen && guardado.clave !== imagen.clave) {
            await this.eliminarImagenTemporal(imagen);
        }
        return { id: guardado.id, imagen: guardado.clave ? await this.spaces.generarUrlFirmada(guardado.clave) : null };
    }

    private async eliminarImagenTemporal(imagen: { bucket: string; clave: string }) {
        await this.spaces.getCliente().send(new DeleteObjectCommand({ Bucket: imagen.bucket, Key: imagen.clave })).catch(() => {});
    }

    private async subirImagen(archivo: { buffer: Buffer; originalname: string }) {
        const cabecera = archivo.buffer.subarray(0, 12);
        const hex = cabecera.toString('hex');
        const formato = hex.startsWith('89504e470d0a1a0a') ? 'png'
            : hex.startsWith('ffd8ff') ? 'jpeg'
            : cabecera.toString('ascii', 0, 4) === 'RIFF' && cabecera.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
        if (!formato) throw new BadRequestException('Adjunta una imagen PNG, JPG o WebP.');
        const clave = 'tdrive/chat/' + randomUUID() + '.' + formato;
        const mime = 'image/' + formato;
        const bucket = this.spaces.getBucket();
        await this.spaces.getCliente().send(new PutObjectCommand({
            Bucket: bucket, Key: clave, Body: archivo.buffer, ContentType: mime, ACL: 'private',
        }));
        const nombre = archivo.originalname.replace(/[\x00-\x1f\x7f\\/]/g, '_').slice(0, 180) || 'foto.' + formato;
        return { clave, mime, bucket, nombre, bytes: archivo.buffer.length, hash: createHash('sha256').update(archivo.buffer).digest() };
    }

    @Post('conversaciones/:id/confirmar')
    async confirmar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { ids?: string[]; leido?: boolean }) {
        const usuario = await this.usuario(req);
        await this.conversacion(id, usuario);
        if (!Array.isArray(body?.ids) || body.ids.length < 1 || body.ids.length > 50 || typeof body.leido !== 'boolean') {
            throw new BadRequestException('Confirmación inválida.');
        }
        const ids = body.ids.map(idValido);
        await this.db.query(`UPDATE chat_confirmaciones r JOIN chat_mensajes m ON m.id=r.mensaje_id
            SET r.recibido_at=COALESCE(r.recibido_at,CURRENT_TIMESTAMP(6)),
                r.leido_at=IF(?,COALESCE(r.leido_at,GREATEST(COALESCE(r.recibido_at,CURRENT_TIMESTAMP(6)),CURRENT_TIMESTAMP(6))),r.leido_at)
            WHERE r.usuario_id=? AND m.conversacion_id=? AND r.mensaje_id IN (?)`, [body.leido, usuario, id, ids]);
        return { ok: true };
    }
}

@Module({ controllers: [ChatInternoController] })
export class ChatInternoModule {}
