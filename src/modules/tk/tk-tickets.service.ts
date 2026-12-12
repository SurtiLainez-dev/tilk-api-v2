import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';

@Injectable()
export class TkTicketsService {
    constructor(private readonly db: DataSource) {}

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

    private async administrar(usuario: number) {
        const [fila] = await this.db.query('SELECT id FROM users WHERE id=? AND tipo_usuario_id=1 AND estado=1', [usuario]);
        if (!fila) throw new ForbiddenException('Solo un administrador puede gestionar agentes.');
    }

    async guardarAgente(usuario: number, agente: string, body: { auditor_id?: unknown; activo?: unknown }) {
        await this.administrar(usuario);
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

    async catalogos(usuario: number) {
        if (!await this.agente(this.db.manager, usuario)) throw new ForbiddenException('Agente de tickets requerido.');
        const [categorias, prioridades, etiquetas] = await Promise.all([
            this.db.query("SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_categories WHERE activo=1 AND cod<>'SCLA' ORDER BY nombre"),
            this.db.query("SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_priorities WHERE activo=1 AND cod<>'TK_SIN_CLASIFICAR' ORDER BY orden,nombre"),
            this.db.query('SELECT CAST(id AS CHAR) id,nombre FROM t_k_task_tags WHERE activo=1 ORDER BY nombre'),
        ]);
        return { categorias, prioridades, etiquetas };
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
        return this.db.transaction(async db => {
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
            await db.query('INSERT INTO t_k_ticket_ingresos (task_id,ruta_origen,captura) VALUES (?,?,?)', [id,ruta,captura]);
            await this.actividad(db, id, usuario, 'TICKET_CREADO', 'Ticket enviado a soporte.');
            return { id, codigo };
        });
    }

    async bandeja(usuario: number) {
        const agente = await this.agente(this.db.manager, usuario);
        const tickets = await this.db.query(`SELECT CAST(t.id AS CHAR) id,t.cod,t.titulo,s.cod estado,
            CAST(t.assigned_to_user_id AS CHAR) responsable_id,CAST(t.auditor_id AS CHAR) auditor_id
            FROM t_k_ticket_ingresos i JOIN t_k_tasks t ON t.id=i.task_id
            JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.deleted_at IS NULL AND (t.requested_by_user_id=? OR t.assigned_to_user_id=? OR t.auditor_id=?
                OR (?=1 AND t.assigned_to_user_id IS NULL))
            ORDER BY (t.assigned_to_user_id IS NULL) DESC,t.id DESC LIMIT 100`, [usuario,usuario,usuario,Number(Boolean(agente))]);
        return { tickets, es_agente: Boolean(agente) };
    }

    async detalle(usuario: number, id: string) {
        const agente = await this.agente(this.db.manager, usuario);
        const [ticket] = await this.db.query(`SELECT CAST(t.id AS CHAR) id,t.cod,t.titulo,t.detalle,s.cod estado,
            CAST(t.assigned_to_user_id AS CHAR) responsable_id,CAST(t.auditor_id AS CHAR) auditor_id,
            i.ruta_origen,REPLACE(TO_BASE64(i.captura),CHAR(10),'') captura
            FROM t_k_ticket_ingresos i JOIN t_k_tasks t ON t.id=i.task_id JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.id=? AND t.deleted_at IS NULL AND (t.requested_by_user_id=? OR t.assigned_to_user_id=? OR t.auditor_id=?
                OR (?=1 AND t.assigned_to_user_id IS NULL))`, [this.id(id),usuario,usuario,usuario,Number(Boolean(agente))]);
        if (!ticket) throw new NotFoundException('Ticket no encontrado.');
        const actividad = await this.db.query(`SELECT accion,detalle,created_at FROM t_k_task_activities
            WHERE task_id=? ORDER BY id DESC LIMIT 40`, [ticket.id]);
        return { ...ticket, actividad, puede_tomar: Boolean(agente && !ticket.responsable_id),
            puede_entregar: ticket.responsable_id === String(usuario) && ['RECIBIDO','TRABAJANDO'].includes(ticket.estado),
            puede_auditar: ticket.auditor_id === String(usuario) && ticket.estado === 'CERRADA_POR_EL_USUARIO' };
    }

    async tomar(usuario: number, ticket: string, body: { categoria?: unknown; prioridad?: unknown; etiquetas?: unknown }) {
        const id = this.id(ticket);
        const categoria = this.id(body.categoria);
        const prioridad = this.id(body.prioridad);
        if (!Array.isArray(body.etiquetas) || !body.etiquetas.length || body.etiquetas.length > 20) {
            throw new BadRequestException('Selecciona entre una y veinte etiquetas.');
        }
        const etiquetas = [...new Set(body.etiquetas.map(valor => this.id(valor)))];
        return this.db.transaction(async db => {
            const agente = await this.agente(db, usuario);
            if (!agente) throw new ForbiddenException('Agente de tickets requerido.');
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
                t_k_task_status_id=?,updated_at=NOW() WHERE id=?`, [usuario,agente.auditor_id,categoria,prioridad,estado,id]);
            await db.query(`INSERT INTO t_k_task_users (task_id,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,created_at,updated_at)
                VALUES (?,?,'RESPONSABLE',1,1,1,0,NOW(),NOW()), (?,?,'AUDITOR',0,1,0,1,NOW(),NOW())`, [id,usuario,id,agente.auditor_id]);
            await db.query('INSERT INTO t_k_task_tag_items (task_id,tag_id,created_at,updated_at) VALUES ' +
                etiquetas.map(() => '(?,?,NOW(),NOW())').join(','), etiquetas.flatMap(tag => [id,tag]));
            await this.actividad(db,id,usuario,'TICKET_TOMADO','Ticket asignado y clasificado.');
            return { ok: true };
        });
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
        const [fila] = await db.query(`SELECT t.assigned_to_user_id,t.auditor_id,s.cod estado
            FROM t_k_ticket_ingresos i JOIN t_k_tasks t ON t.id=i.task_id JOIN t_k_task_statuses s ON s.id=t.t_k_task_status_id
            WHERE t.id=? AND t.deleted_at IS NULL FOR UPDATE`, [id]);
        if (!fila) throw new NotFoundException('Ticket no encontrado.');
        return fila;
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
