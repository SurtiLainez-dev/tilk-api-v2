import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { SpacesService } from '../spaces/spaces.service.js';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { actualizarMensajeInterno, obtenerConversacionInterna, usuarioInterno } from '../chat-interno/chat-interno-mensajes.js';

const RESPONSABLE_IT = '2';

@Injectable()
export class TkTicketsService {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    private texto(valor: unknown, maximo: number, obligatorio = true): string | null {
        if (valor == null && !obligatorio) return null;
        if (typeof valor !== 'string' || valor.length > maximo || (obligatorio && !valor.trim())) {
            throw new BadRequestException('Revisa los campos requeridos y su longitud.');
        }
        return valor.trim() || null;
    }

    private id(valor: unknown): string {
        if ((typeof valor !== 'string' && typeof valor !== 'number') || !/^[1-9]\d{0,19}$/.test(String(valor))) {
            throw new BadRequestException('Identificador inválido.');
        }
        return String(valor);
    }

    private async agente(db: EntityManager, usuario: number) {
        const [fila] = await db.query(`SELECT a.user_id, a.auditor_id FROM t_k_agentes_tickets a
            JOIN users auditor ON auditor.id=a.auditor_id AND auditor.estado=1
            WHERE a.user_id=? AND a.activo=1 AND a.auditor_id<>a.user_id`, [usuario]);
        return fila;
    }

    private async esAdministrador(usuario: number, db = this.db.manager) {
        const [fila] = await db.query('SELECT id FROM users WHERE id=? AND tipo_usuario_id=1 AND estado=1', [usuario]);
        return Boolean(fila);
    }

    async guardarAgente(usuario: number, agente: string, body: { auditor_id?: unknown; activo?: unknown }) {
        if (!await this.esAdministrador(usuario)) throw new ForbiddenException('Solo un administrador puede gestionar agentes.');
        const agenteId = this.id(agente);
        const auditor = this.id(body.auditor_id);
        if (agenteId === auditor || typeof body.activo !== 'boolean') {
            throw new BadRequestException('Selecciona un auditor distinto al agente e indica si está activo.');
        }
        const usuarios = await this.db.query('SELECT id FROM users WHERE id IN (?,?) AND estado=1', [agenteId, auditor]);
        if (usuarios.length !== 2) throw new BadRequestException('El agente y el auditor deben ser usuarios activos.');
        await this.db.query(`INSERT INTO t_k_agentes_tickets (user_id,auditor_id,activo) VALUES (?,?,?)
            ON DUPLICATE KEY UPDATE auditor_id=?,activo=?`, [agenteId, auditor, body.activo, auditor, body.activo]);
        return { ok: true };
    }

    async catalogos(usuario: number, ticket?: string) {
        const [agente, administrador] = await Promise.all([this.agente(this.db.manager, usuario), this.esAdministrador(usuario)]);
        if (!agente && !administrador && (!ticket || !(await this.detalle(usuario,ticket)).puede_etiquetar)) {
            throw new ForbiddenException('Acceso a soporte requerido.');
        }
        const [categorias, prioridades, etiquetas] = await Promise.all([
            this.db.query("SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_categories WHERE activo=1 AND cod<>'SCLA' ORDER BY nombre"),
            this.db.query("SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_priorities WHERE activo=1 AND cod<>'TK_SIN_CLASIFICAR' ORDER BY orden,nombre"),
            this.db.query('SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_tags WHERE activo=1 ORDER BY nombre'),
        ]);
        const participantes = administrador ? await this.db.query(`
            SELECT CAST(u.id AS CHAR) id, COALESCE(NULLIF(TRIM(CONCAT_WS(' ',c.nombres,c.apellidos)),''),u.usuario) nombre
            FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id WHERE ${usuarioInterno} ORDER BY nombre,u.id`) : [];
        return { categorias, prioridades, etiquetas, participantes, auditor_predeterminado: agente ? String(agente.auditor_id) : null };
    }

    async crear(usuario: number, body: { titulo?: unknown; detalle?: unknown; ruta?: unknown; captura?: unknown }) {
        const titulo = this.texto(body.titulo, 255);
        const detalle = this.texto(body.detalle, 8000);
        const ruta = this.texto(body.ruta, 500, false);
        if (ruta && (!ruta.startsWith('/') || ruta.startsWith('//'))) throw new BadRequestException('Ruta de origen inválida.');
        const base64 = this.texto(body.captura, 75_000, false);
        const captura = base64 ? Buffer.from(base64, 'base64') : null;
        if (captura && (captura.length > 56_250 || captura.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || captura.toString('base64') !== base64)) {
            throw new BadRequestException('La captura debe ser PNG y caber en el límite de la captura.');
        }
        let objeto: string | undefined;
        try { return await this.db.transaction(async db => {
            const uuid = randomUUID();
            const codigo = `TKT-${uuid.toUpperCase()}`;
            const result = await db.query(`INSERT INTO t_k_tasks (uuid,cod,titulo,detalle,created_by_user_id,requested_by_user_id,
                t_k_task_type_id,t_k_task_category_id,t_k_task_status_id,t_k_task_priority_id,es_ticket,es_privada,created_at,updated_at)
                SELECT ?,?,?,?,?,?,ty.id,ca.id,st.id,pr.id,1,1,NOW(),NOW()
                FROM t_k_task_types ty,t_k_task_categories ca,t_k_task_statuses st,t_k_task_priorities pr
                WHERE ty.cod='TKT' AND ca.cod='SCLA' AND st.cod='PENDIENTE' AND pr.cod='TK_SIN_CLASIFICAR'
                ORDER BY ty.id,ca.id,st.id,pr.id LIMIT 1`, [uuid,codigo,titulo,detalle,usuario,usuario]);
            if (result.affectedRows !== 1) throw new ConflictException('Falta configurar el catálogo de tickets.');
            const [{ id }] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            await db.query('INSERT INTO t_k_ticket_ingresos (task_id,ruta_origen,captura) VALUES (?,?,?)', [id,ruta,null]);
            if (captura) {
                objeto = await this.subirDocumento(captura, 'image/png', 'png');
                await this.registrarDocumento(db, id, usuario, objeto, 'Captura del ticket.png', 'image/png', 'png', captura.length);
            }
            await this.actividad(db, id, usuario, 'TICKET_CREADO', 'Ticket enviado a soporte.');
            return { id, codigo };
        }); } catch (error) {
            if (objeto) await this.borrarObjeto(objeto);
            throw error;
        }
    }

    async bandeja(usuario: number) {
        const [agente, administrador] = await Promise.all([this.agente(this.db.manager, usuario), this.esAdministrador(usuario)]);
        const tickets = await this.db.query(`SELECT CAST(t.id AS CHAR) id,t.cod,t.titulo,s.cod estado,
            CAST(t.assigned_to_user_id AS CHAR) responsable_id,CAST(t.auditor_id AS CHAR) auditor_id
            FROM t_k_tasks t LEFT JOIN t_k_ticket_ingresos i ON t.id=i.task_id
            JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.deleted_at IS NULL AND t.es_ticket=1 AND (i.task_id IS NOT NULL OR t.cod LIKE 'TKT-%')
                AND (t.created_by_user_id=? OR t.requested_by_user_id=? OR t.assigned_to_user_id=? OR t.auditor_id=?
                OR (?=1 AND t.assigned_to_user_id IS NULL))
            ORDER BY (t.assigned_to_user_id IS NULL) DESC,t.id DESC LIMIT 100`, [usuario,usuario,usuario,usuario,Number(Boolean(agente || administrador))]);
        return { tickets, es_agente: Boolean(agente), ve_cola_soporte: Boolean(agente || administrador) };
    }

    async detalle(usuario: number, id: string) {
        const [agente, administrador] = await Promise.all([this.agente(this.db.manager, usuario), this.esAdministrador(usuario)]);
        const [ticket] = await this.db.query(`SELECT CAST(t.id AS CHAR) id,t.cod,t.titulo,t.detalle,s.cod estado,
            CAST(t.assigned_to_user_id AS CHAR) responsable_id,CAST(t.auditor_id AS CHAR) auditor_id,
            i.ruta_origen,REPLACE(TO_BASE64(i.captura),CHAR(10),'') captura,
            DATE_FORMAT(t.fecha_inicio,'%Y-%m-%d') fecha_inicio
            FROM t_k_tasks t LEFT JOIN t_k_ticket_ingresos i ON t.id=i.task_id JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.id=? AND t.deleted_at IS NULL AND t.es_ticket=1 AND (i.task_id IS NOT NULL OR t.cod LIKE 'TKT-%')
                AND (t.created_by_user_id=? OR t.requested_by_user_id=? OR t.assigned_to_user_id=? OR t.auditor_id=?
                OR (?=1 AND t.assigned_to_user_id IS NULL))`, [this.id(id),usuario,usuario,usuario,usuario,Number(Boolean(agente || administrador))]);
        if (!ticket) throw new NotFoundException('Ticket no encontrado.');
        const [actividad, etiquetas] = await Promise.all([this.db.query(`SELECT accion,detalle,created_at FROM t_k_task_activities
            WHERE task_id=? ORDER BY id DESC LIMIT 40`, [ticket.id]), this.db.query(`SELECT CAST(g.id AS CHAR) id,g.nombre FROM t_k_task_tag_items i
            JOIN t_k_task_tags g ON g.id=i.tag_id WHERE i.task_id=? ORDER BY g.nombre`, [ticket.id])]);
        return { ...ticket, actividad, etiquetas, usuario_id: String(usuario), administrador,
            puede_etiquetar: administrador || ticket.responsable_id === String(usuario),
            puede_editar_inicio: administrador || ticket.responsable_id === String(usuario), puede_tomar: Boolean((agente || administrador) && !ticket.responsable_id && ticket.estado === 'PENDIENTE'),
            autoauditoria_al_tomar: administrador && String(usuario) === RESPONSABLE_IT,
            puede_asignar: Boolean(administrador && !ticket.responsable_id && ticket.estado === 'PENDIENTE'),
            puede_entregar: ticket.responsable_id === String(usuario) && ['RECIBIDO','TRABAJANDO'].includes(ticket.estado),
            puede_auditar: ticket.auditor_id === String(usuario) && ticket.estado === 'CERRADA_POR_EL_USUARIO' };
    }

    async tomar(usuario: number, ticket: string, body: { categoria?: unknown; prioridad?: unknown; etiquetas?: unknown; responsable_id?: unknown; auditor_id?: unknown }) {
        const id = this.id(ticket);
        const categoria = this.id(body.categoria);
        const prioridad = this.id(body.prioridad);
        if (!Array.isArray(body.etiquetas) || !body.etiquetas.length || body.etiquetas.length > 20) {
            throw new BadRequestException('Selecciona entre una y veinte etiquetas.');
        }
        const etiquetas = [...new Set(body.etiquetas.map(valor => this.id(valor)))];
        let objeto: string | undefined;
        try { return await this.db.transaction(async db => {
            const [agente, administrador] = await Promise.all([this.agente(db, usuario), this.esAdministrador(usuario, db)]);
            if (!agente && !administrador) throw new ForbiddenException('Agente de tickets requerido.');
            if (!administrador && (body.responsable_id != null || body.auditor_id != null)) throw new ForbiddenException('Solo administración puede asignar tickets.');
            const responsable = body.responsable_id == null ? String(usuario) : this.id(body.responsable_id);
            const autoauditoria = administrador && String(usuario) === RESPONSABLE_IT && responsable === RESPONSABLE_IT;
            const auditor = autoauditoria ? RESPONSABLE_IT : body.auditor_id == null
                ? (agente ? String(agente.auditor_id) : null) : this.id(body.auditor_id);
            if (!auditor || (!autoauditoria && responsable === auditor)) {
                throw new BadRequestException('Selecciona un auditor activo distinto al responsable.');
            }
            if (administrador) {
                const activos = await db.query(`SELECT u.id FROM users u WHERE u.id IN (?,?) AND ${usuarioInterno}`, [responsable, auditor]);
                if (activos.length !== (autoauditoria ? 1 : 2)) throw new BadRequestException('Selecciona dos usuarios internos activos.');
            }
            const fila = await this.bloquear(db, id);
            if (fila.assigned_to_user_id || fila.estado !== 'PENDIENTE') throw new ConflictException('El ticket ya no está disponible.');
            const [[ca], [pr], tags] = await Promise.all([
                db.query("SELECT id FROM t_k_task_categories WHERE id=? AND activo=1 AND cod<>'SCLA'", [categoria]),
                db.query("SELECT id FROM t_k_task_priorities WHERE id=? AND activo=1 AND cod<>'TK_SIN_CLASIFICAR'", [prioridad]),
                db.query('SELECT id FROM t_k_task_tags WHERE id IN (?) AND activo=1', [etiquetas]),
            ]);
            if (!ca || !pr || tags.length !== etiquetas.length) throw new BadRequestException('La clasificación contiene valores inactivos o inexistentes.');
            const estado = await this.estado(db, 'RECIBIDO');
            await db.query(`UPDATE t_k_tasks SET assigned_to_user_id=?,auditor_id=?,t_k_task_category_id=?,t_k_task_priority_id=?,
                t_k_task_status_id=?,fecha_inicio=COALESCE(fecha_inicio,CURDATE()),updated_at=NOW() WHERE id=?`, [responsable,auditor,categoria,prioridad,estado,id]);
            // task_id y user_id forman una clave única. El auditor también queda en t_k_tasks.
            await db.query(`INSERT INTO t_k_task_users (task_id,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,created_at,updated_at)
                VALUES (?,?,'RESPONSABLE',1,1,1,?,NOW(),NOW())`, [id,responsable,Number(autoauditoria)]);
            if (!autoauditoria) {
                await db.query(`INSERT INTO t_k_task_users (task_id,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,created_at,updated_at)
                    VALUES (?,?,'AUDITOR',0,1,0,1,NOW(),NOW())`, [id,auditor]);
            }
            await db.query('INSERT INTO t_k_task_tag_items (task_id,tag_id,created_at,updated_at) VALUES ' +
                etiquetas.map(() => '(?,?,NOW(),NOW())').join(','), etiquetas.flatMap(tag => [id,tag]));
            if (fila.captura?.length) {
                objeto = await this.subirDocumento(fila.captura, 'image/png', 'png');
                await this.registrarDocumento(db, id, fila.creador_id ?? usuario, objeto, 'Captura del ticket.png', 'image/png', 'png', fila.captura.length);
                await db.query('UPDATE t_k_ticket_ingresos SET captura=NULL WHERE task_id=?', [id]);
            }
            await this.actividad(db,id,usuario,'TICKET_TOMADO','Ticket asignado y clasificado.');
            await this.avisarApertura(db, usuario, fila.creador_id, fila.cod);
            return { ok: true };
        }); } catch (error) {
            if (objeto) await this.borrarObjeto(objeto);
            throw error;
        }
    }

    async comentarios(usuario: number, id: string) {
        await this.detalle(usuario, id);
        const filas: { usuario: string; user_id: string; id: string; parent_id: string | null }[] = await this.db.query(`SELECT CAST(c.id AS CHAR) id,CAST(c.parent_id AS CHAR) parent_id,c.comentario,c.tipo,c.interno,c.editado,
            c.created_at,CAST(c.user_id AS CHAR) user_id,u.usuario
            FROM t_k_task_comments c JOIN users u ON u.id=c.user_id
            WHERE c.task_id=? AND c.deleted_at IS NULL AND c.interno=0 ORDER BY c.id`, [id]);
        return filas.map(({ usuario: nombre, user_id, ...fila }) => ({ ...fila, id: Number(fila.id), parent_id: fila.parent_id == null ? null : Number(fila.parent_id), user: { id: user_id, usuario: nombre } }));
    }

    async comentar(usuario: number, id: string, body: { comentario?: unknown; parent_id?: unknown }) {
        await this.detalle(usuario, id);
        const comentario = this.texto(body?.comentario, 8000);
        const padre = body?.parent_id == null ? null : this.id(body.parent_id);
        if (padre) {
            const [existe] = await this.db.query('SELECT id FROM t_k_task_comments WHERE id=? AND task_id=? AND deleted_at IS NULL AND interno=0', [padre,id]);
            if (!existe) throw new BadRequestException('El comentario original no pertenece al ticket.');
        }
        await this.db.query(`INSERT INTO t_k_task_comments (task_id,user_id,parent_id,comentario,tipo,interno,editado,created_at,updated_at)
            VALUES (?,?,?,?,?,0,0,NOW(),NOW())`, [id,usuario,padre,comentario,padre?'RESPUESTA':'COMENTARIO']);
        return { ok: true };
    }

    async etiquetas(usuario: number, id: string, valores: unknown) {
        const ticket = await this.detalle(usuario,id);
        if (!ticket.puede_etiquetar) throw new ForbiddenException('Solo administración o el responsable pueden editar las etiquetas.');
        if (!Array.isArray(valores) || valores.length > 20) throw new BadRequestException('Selecciona hasta veinte etiquetas.');
        const ids = [...new Set(valores.map(valor => this.id(valor)))];
        await this.db.transaction(async db => {
            const fila = await this.bloquear(db,id);
            if (!ticket.administrador && String(fila.assigned_to_user_id) !== String(usuario)) throw new ForbiddenException();
            const tags = ids.length ? await db.query('SELECT id FROM t_k_task_tags WHERE activo=1 AND id IN (?)',[ids]) : [];
            if (tags.length !== ids.length) throw new BadRequestException('Hay etiquetas inactivas o inexistentes.');
            await db.query('DELETE FROM t_k_task_tag_items WHERE task_id=?',[id]);
            if (ids.length) await db.query('INSERT INTO t_k_task_tag_items (task_id,tag_id,created_at,updated_at) VALUES ' +
                ids.map(() => '(?,?,NOW(),NOW())').join(','), ids.flatMap(tag => [id,tag]));
        });
        return { ok: true };
    }

    async documentos(usuario: number, id: string) {
        await this.detalle(usuario, id);
        const filas: { ruta: string }[] = await this.db.query(`SELECT CAST(id AS CHAR) id,nombre_original,ruta,extension,mime_type,peso_bytes,detalle,created_at
            FROM t_k_task_attachments WHERE task_id=? AND deleted_at IS NULL ORDER BY id DESC`, [id]);
        return Promise.all(filas.map(async fila => ({ ...fila, url: await this.spaces.generarUrlFirmada(fila.ruta) })));
    }

    async adjuntar(usuario: number, id: string, archivo?: { originalname: string; buffer: Buffer }, detalle?: string) {
        await this.detalle(usuario,id);
        if (!archivo?.buffer?.length) throw new BadRequestException('Selecciona un archivo.');
        const b=archivo.buffer;
        const hex=b.subarray(0,8).toString('hex');
        const formato = hex === '89504e470d0a1a0a' ? ['png','image/png']
            : hex.startsWith('ffd8ff') ? ['jpg','image/jpeg']
            : b.subarray(0,4).toString() === 'RIFF' && b.subarray(8,12).toString() === 'WEBP' ? ['webp','image/webp']
            : b.subarray(0,5).toString() === '%PDF-' ? ['pdf','application/pdf'] : null;
        if (!formato) throw new BadRequestException('Selecciona una imagen PNG, JPG, WebP o un PDF.');
        const [extension,mime] = formato;
        const nombre = archivo.originalname.replace(/[\\/]/g,'_').slice(0,255) || 'Documento.' + extension;
        const nota = this.texto(detalle,1000,false);
        const objeto = await this.subirDocumento(b,mime,extension);
        try {
            await this.registrarDocumento(this.db.manager,id,usuario,objeto,nombre,mime,extension,b.length,nota);
        } catch (error) {
            await this.borrarObjeto(objeto);
            throw error;
        }
        return { ok: true };
    }

    private async subirDocumento(buffer: Buffer,mime: string,extension: string) {
        const ruta = 'tk/tickets/' + randomUUID() + '.' + extension;
        await this.spaces.getCliente().send(new PutObjectCommand({ Bucket:this.spaces.getBucket(), Key:ruta, Body:buffer, ContentType:mime, ACL:'private' }));
        return ruta;
    }

    private async borrarObjeto(ruta: string) {
        await this.spaces.getCliente().send(new DeleteObjectCommand({ Bucket:this.spaces.getBucket(), Key:ruta })).catch(() => {});
    }

    private async registrarDocumento(db: EntityManager, id: string, usuario: number|string, ruta: string, nombre: string,
        mime: string, extension: string, bytes: number, detalle: string | null = null) {
        await db.query(`INSERT INTO t_k_task_attachments (task_id,uploaded_by_user_id,nombre_original,nombre_guardado,ruta,
            extension,mime_type,peso_bytes,detalle,es_evidencia,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,NOW(),NOW())`,
        [id,usuario,nombre,ruta.split('/').pop(),ruta,extension,mime,bytes,detalle]);
    }

    async resolver(usuario: number, id: string, accion: string, comentario: unknown) {
        id = this.id(id);
        const detalle = this.texto(comentario, 8000);
        return this.db.transaction(async db => {
            const fila = await this.bloquear(db, id);
            const entrega = accion === 'entregar';
            const aprueba = accion === 'aprobar';
            if (!entrega && !aprueba && accion !== 'devolver') throw new BadRequestException('Acción inválida.');
            if (String(entrega ? fila.assigned_to_user_id : fila.auditor_id) !== String(usuario)) {
                throw new ForbiddenException(entrega ? 'Solo el responsable puede entregar el ticket.' : 'Solo el auditor asignado puede decidir el cierre.');
            }
            if (entrega ? !['RECIBIDO','TRABAJANDO'].includes(fila.estado) : fila.estado !== 'CERRADA_POR_EL_USUARIO') {
                throw new ConflictException('La acción no corresponde al estado actual del ticket.');
            }
            const estado = await this.estado(db, entrega ? 'CERRADA_POR_EL_USUARIO' : aprueba ? 'COMPLETADA' : 'TRABAJANDO');
            await db.query(`UPDATE t_k_tasks SET t_k_task_status_id=?,fecha_cierre=IF(?,CURDATE(),NULL),
                closed_by_user_id=?,porcentaje_avance=?,updated_at=NOW() WHERE id=?`, [estado,aprueba,aprueba ? usuario : null,aprueba || entrega ? 100 : 0,id]);
            await this.actividad(db,id,usuario,entrega ? 'TICKET_ENTREGADO' : aprueba ? 'TICKET_CERRADO' : 'TICKET_DEVUELTO',detalle!);
            return { ok: true };
        });
    }

    private async bloquear(db: EntityManager, id: string) {
        const [fila] = await db.query(`SELECT t.assigned_to_user_id,t.auditor_id,s.cod estado,t.cod,
            CAST(COALESCE(t.created_by_user_id,t.requested_by_user_id) AS CHAR) creador_id,i.captura
            FROM t_k_tasks t LEFT JOIN t_k_ticket_ingresos i ON t.id=i.task_id JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.id=? AND t.deleted_at IS NULL AND t.es_ticket=1 AND (i.task_id IS NOT NULL OR t.cod LIKE 'TKT-%') FOR UPDATE`, [id]);
        if (!fila) throw new NotFoundException('Ticket no encontrado.');
        return fila;
    }

    private async avisarApertura(db: EntityManager, usuario: number, creador: string | null, codigo: string) {
        const autor = String(usuario);
        if (!creador || creador === autor) return;
        const usuarios: { id: string; nombre: string }[] = await db.query(`
            SELECT CAST(u.id AS CHAR) id, COALESCE(NULLIF(TRIM(CONCAT_WS(' ',c.nombres,c.apellidos)),''),u.usuario) nombre
            FROM users u LEFT JOIN colaboradors c ON c.id=u.colaborador_id WHERE u.id IN (?,?) AND ${usuarioInterno}`, [autor, creador]);
        const agente = usuarios.find(fila => fila.id === autor);
        if (!agente || usuarios.length !== 2) return;
        const conversacion = await obtenerConversacionInterna(db, autor, creador);
        const mensaje = await db.query('INSERT INTO chat_mensajes (conversacion_id,autor_id,envio_uuid,contenido) VALUES (?,?,?,?)',
            [conversacion, autor, randomUUID(), agente.nombre + ' ha abierto tu ticket ' + codigo + '.']);
        await actualizarMensajeInterno(db, conversacion, String(mensaje.insertId), creador);
    }

    private async estado(db: EntityManager, codigo: string) {
        const [fila] = await db.query('SELECT id FROM t_k_task_statuses WHERE cod=? AND activo=1 ORDER BY id LIMIT 1', [codigo]);
        if (!fila) throw new ConflictException('El estado necesario no está configurado.');
        return fila.id;
    }

    private async actividad(db: EntityManager, id: string, usuario: number, accion: string, detalle: string) {
        await db.query('INSERT INTO t_k_task_activities (task_id,user_id,accion,detalle,created_at,updated_at) VALUES (?,?,?,?,NOW(),NOW())',
            [id,usuario,accion,detalle]);
    }
}
