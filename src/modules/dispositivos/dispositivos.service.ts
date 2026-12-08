import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';

const estados = ['DETECTADO', 'PENDIENTE', 'AUTORIZADO', 'SUSPENDIDO', 'REVOCADO'];
const tipos = ['WEB', 'ELECTRON', 'MOVIL', 'TABLET'];
export const respuestaDispositivo = <T>(data: T, message = 'Operación completada.') => ({ success: true, message, data });
export type ActorDispositivo = { id: number; ip?: string; navegador?: string };

@Injectable()
export class DispositivosService {
    constructor(private readonly db: DataSource) {}

    async administrador(id: number) {
        const [usuario] = await this.db.query('SELECT tipo_usuario_id, estado FROM users WHERE id = ?', [id]);
        if (Number(usuario?.tipo_usuario_id) !== 1 || Number(usuario?.estado) !== 1) {
            throw new ForbiddenException('No autorizado para administrar dispositivos.');
        }
    }

    texto(valor: unknown, max: number, obligatorio = false): string | null {
        if (valor == null && !obligatorio) return null;
        if (typeof valor !== 'string' || valor.trim().length > max || (obligatorio && !valor.trim())) {
            throw new BadRequestException('Revisa la longitud de los datos ingresados.');
        }
        return valor.trim() || null;
    }

    paginacion(query: Record<string, unknown>) {
        const page = Number(query.page ?? 1);
        const limit = Number(query.per_page ?? 20);
        if (!Number.isSafeInteger(page) || page < 1 || page > 100000 ||
            !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('Paginación inválida.');
        return { page, limit, offset: (page - 1) * limit };
    }

    async buscar(manager: EntityManager, uuid: string, bloquear = false) {
        const [equipo] = await manager.query(
            'SELECT id, uuid, nombre, tipo, estado, sistema_operativo, navegador, ultima_ip, ultimo_acceso_at, detectado_at, autorizado_at, revocado_at FROM dispositivos WHERE uuid = ?' +
                (bloquear ? ' FOR UPDATE' : ''), [uuid],
        );
        if (!equipo) throw new NotFoundException('Dispositivo no encontrado.');
        return equipo;
    }

    async evento(manager: EntityManager, id: string, actor: ActorDispositivo | null, evento: string, descripcion: string, resultado = 'OK') {
        await manager.query(`
            INSERT INTO dispositivo_eventos (dispositivo_id,user_id,evento,resultado,ip,user_agent,descripcion,created_at)
            VALUES (?,?,?,?,?,?,?,NOW())
        `, [id, actor?.id ?? null, evento, resultado, actor?.ip ?? null, actor?.navegador?.slice(0, 255) ?? null, descripcion]);
    }

    async listar(query: Record<string, unknown>) {
        const { page, limit, offset } = this.paginacion(query);
        const buscar = this.texto(query.buscar, 120);
        const estado = this.texto(query.estado, 20);
        const sucursal = this.sucursal(query.sucursal_id);
        if (estado && !estados.includes(estado)) throw new BadRequestException('Estado inválido.');
        const filtro = `WHERE (? IS NULL OR d.estado = ?) AND (? IS NULL OR d.sucursal_id = ?)
            AND (? IS NULL OR CONCAT_WS(' ', d.nombre, d.sistema_operativo, d.navegador, d.uuid) LIKE ?)`;
        const args = [estado, estado, sucursal, sucursal, buscar, buscar && '%' + buscar + '%'];
        const [[{ total }], dispositivos, resumenFilas] = await Promise.all([
            this.db.query('SELECT COUNT(*) total FROM dispositivos d ' + filtro, args),
            this.db.query(`
                SELECT d.uuid,d.nombre,d.tipo,d.sistema_operativo,d.navegador,d.estado,s.nombre sucursal,
                    u.usuario autorizado_por,d.detectado_at,d.autorizado_at,d.ultimo_acceso_at,d.revocado_at,d.ultima_ip,d.created_at,
                    (SELECT COUNT(*) FROM dispositivo_users du WHERE du.dispositivo_id=d.id) total_usuarios,
                    (SELECT COUNT(*) FROM dispositivo_users du WHERE du.dispositivo_id=d.id AND du.active=1) usuarios_autorizados
                FROM dispositivos d LEFT JOIN sucursals s ON s.id=d.sucursal_id LEFT JOIN users u ON u.id=d.autorizado_por
                ${filtro} ORDER BY d.id DESC LIMIT ? OFFSET ?
            `, [...args, limit, offset]),
            this.db.query('SELECT estado,COUNT(*) total FROM dispositivos GROUP BY estado'),
        ]);
        const resumen = { total: 0, detectados: 0, pendientes: 0, autorizados: 0, suspendidos: 0, revocados: 0 };
        for (const fila of resumenFilas) {
            const clave = (String(fila.estado).toLowerCase() + 's') as keyof typeof resumen;
            if (clave in resumen) resumen[clave] = Number(fila.total);
            resumen.total += Number(fila.total);
        }
        return respuestaDispositivo({ resumen, current_page: page, per_page: limit, total: Number(total),
            last_page: Math.max(1, Math.ceil(Number(total) / limit)),
            dispositivos: dispositivos.map((d: any) => ({ ...d, total_usuarios: Number(d.total_usuarios), usuarios_autorizados: Number(d.usuarios_autorizados) })) });
    }

    async detalle(uuid: string) {
        const { id, ...dispositivo } = await this.buscar(this.db.manager, uuid);
        const [usuarios, eventos] = await Promise.all([
            this.db.query(`SELECT u.usuario,u.email,u.estado usuario_estado,
                TRIM(CONCAT_WS(' ',c.nombres,c.apellidos)) nombre_completo,s.nombre sucursal,du.active,du.autorizado_at,du.revocado_at
                FROM dispositivo_users du JOIN users u ON u.id=du.user_id LEFT JOIN colaboradors c ON c.id=u.colaborador_id
                LEFT JOIN sucursals s ON s.id=c.sucursal_id WHERE du.dispositivo_id=? ORDER BY c.nombres,u.usuario`, [id]),
            this.db.query(`SELECT e.evento,e.resultado,e.ip,e.descripcion,e.created_at,u.usuario
                FROM dispositivo_eventos e LEFT JOIN users u ON u.id=e.user_id
                WHERE e.dispositivo_id=? ORDER BY e.created_at DESC,e.id DESC LIMIT 50`, [id]),
        ]);
        return respuestaDispositivo({ dispositivo, usuarios: usuarios.map((u: any) => ({ ...u, active: Number(u.active) === 1 })), eventos });
    }

    async buscarUsuarios(termino: unknown) {
        const buscar = '%' + this.texto(termino, 100, true) + '%';
        return this.db.query(`SELECT u.id,u.usuario,u.email,u.estado,c.estado colaborador_estado,
                TRIM(CONCAT_WS(' ',c.nombres,c.apellidos)) nombre_completo,s.nombre sucursal
            FROM users u JOIN colaboradors c ON c.id=u.colaborador_id LEFT JOIN sucursals s ON s.id=c.sucursal_id
            WHERE u.cliente_id IS NULL AND u.estado=1 AND c.estado=1
              AND CONCAT_WS(' ',u.usuario,u.email,c.nombres,c.apellidos) LIKE ?
            ORDER BY u.usuario LIMIT 30`, [buscar]);
    }

    private sucursal(valor: unknown) {
        if (valor == null || valor === '') return null;
        if (!/^[1-9]\d{0,19}$/.test(String(valor))) throw new BadRequestException('Sucursal inválida.');
        return String(valor);
    }

    async guardar(body: Record<string, unknown>, actor: ActorDispositivo, uuid: string = randomUUID(), existente = false) {
        const nombre = this.texto(body.nombre, 120, true);
        const tipo = this.texto(body.tipo, 20, true);
        if (!tipo || !tipos.includes(tipo)) throw new BadRequestException('Tipo de dispositivo inválido.');
        const sucursal = this.sucursal(body.sucursal_id);
        return this.db.transaction(async manager => {
            if (sucursal && !(await manager.query('SELECT id FROM sucursals WHERE id=?', [sucursal])).length) {
                throw new BadRequestException('Sucursal no encontrada.');
            }
            if (existente) {
                const equipo = await this.buscar(manager, uuid, true);
                await manager.query('UPDATE dispositivos SET nombre=?,tipo=?,sucursal_id=?,updated_at=NOW() WHERE id=?',
                    [nombre, tipo, sucursal, equipo.id]);
                await this.evento(manager, equipo.id, actor, 'DISPOSITIVO_ACTUALIZADO', 'Información del dispositivo actualizada.');
                return respuestaDispositivo({ uuid, estado: equipo.estado });
            }
            const resultado = await manager.query(`INSERT INTO dispositivos
                (uuid,nombre,tipo,sistema_operativo,navegador,sucursal_id,estado,detectado_at,created_at,updated_at)
                VALUES (?,?,?,?,?,?,'DETECTADO',NOW(),NOW(),NOW())`,
            [uuid, nombre, tipo, this.texto(body.sistema_operativo, 60), this.texto(body.navegador, 60), sucursal]);
            await this.evento(manager, resultado.insertId, actor, 'DISPOSITIVO_REGISTRADO', 'Dispositivo registrado por un administrador.');
            return respuestaDispositivo({ uuid, estado: 'DETECTADO' }, 'Dispositivo registrado.');
        });
    }

    async estado(uuid: string, body: Record<string, unknown>, actor: ActorDispositivo) {
        const estado = this.texto(body.estado, 20, true);
        if (!estado || !estados.slice(2).includes(estado)) throw new BadRequestException('Estado inválido.');
        const motivo = this.texto(body.motivo, 200);
        return this.db.transaction(async manager => {
            const d = await this.buscar(manager, uuid, true);
            if (d.estado === 'REVOCADO') throw new ConflictException('El dispositivo está revocado.');
            await manager.query(`UPDATE dispositivos SET estado=?,autorizado_por=IF(?='AUTORIZADO',?,autorizado_por),
                autorizado_at=IF(?='AUTORIZADO',NOW(),autorizado_at),revocado_at=IF(?='REVOCADO',NOW(),revocado_at),updated_at=NOW() WHERE id=?`,
            [estado, estado, actor.id, estado, estado, d.id]);
            if (estado !== 'AUTORIZADO') await manager.query(`UPDATE dispositivo_users SET active=0,revocado_por=?,revocado_at=NOW(),updated_at=NOW()
                WHERE dispositivo_id=? AND active=1`, [actor.id, d.id]);
            await this.evento(manager, d.id, actor, 'ESTADO_DISPOSITIVO_CAMBIADO', `Estado actualizado a ${estado}.${motivo ? ' ' + motivo : ''}`);
            return respuestaDispositivo({ uuid, estado });
        });
    }

    async usuario(uuid: string, body: Record<string, unknown>, actor: ActorDispositivo) {
        const nombre = this.texto(body.usuario, 100, true);
        const activo = body.active;
        if (typeof activo !== 'boolean') throw new BadRequestException('Asignación inválida.');
        return this.db.transaction(async manager => {
            const d = await this.buscar(manager, uuid, true);
            const [usuario] = await manager.query(`SELECT u.id,u.estado,c.estado colaborador_estado FROM users u
                JOIN colaboradors c ON c.id=u.colaborador_id WHERE u.usuario=? AND u.cliente_id IS NULL`, [nombre]);
            if (!usuario) throw new NotFoundException('Usuario no encontrado.');
            if (activo && (d.estado !== 'AUTORIZADO' || Number(usuario.estado) !== 1 || Number(usuario.colaborador_estado) !== 1)) {
                throw new ConflictException('El dispositivo debe estar autorizado y el usuario y colaborador deben estar activos.');
            }
            await this.asignar(manager, d.id, usuario.id, activo, actor.id);
            await this.evento(manager, d.id, actor, activo ? 'USUARIO_AUTORIZADO' : 'USUARIO_DESAUTORIZADO', `Asignación modificada para ${nombre}.`);
            return respuestaDispositivo(null, 'Asignación actualizada.');
        });
    }

    async asignar(manager: EntityManager, equipo: string, usuario: string, activo: boolean, actor: number) {
        await manager.query(`INSERT INTO dispositivo_users
            (dispositivo_id,user_id,active,autorizado_por,autorizado_at,revocado_por,revocado_at,created_at,updated_at)
            VALUES (?,?,?,?,IF(?,NOW(),NULL),?,IF(?,NOW(),NULL),NOW(),NOW())
            ON DUPLICATE KEY UPDATE active=VALUES(active),autorizado_por=COALESCE(VALUES(autorizado_por),autorizado_por),
                autorizado_at=COALESCE(VALUES(autorizado_at),autorizado_at),revocado_por=VALUES(revocado_por),revocado_at=VALUES(revocado_at),updated_at=NOW()`,
        [equipo, usuario, activo, activo ? actor : null, activo, activo ? null : actor, !activo]);
    }

    async solicitudes(query: Record<string, unknown>) {
        const { page, limit, offset } = this.paginacion(query);
        const estado = this.texto(query.estado, 20);
        if (estado && !['PENDIENTE','APROBADA','RECHAZADA','CANCELADA','EXPIRADA'].includes(estado)) {
            throw new BadRequestException('Estado de solicitud inválido.');
        }
        const desde = `FROM dispositivo_solicitudes ds JOIN dispositivos d ON d.id=ds.dispositivo_id
            JOIN users u ON u.id=ds.user_id LEFT JOIN colaboradors c ON c.id=u.colaborador_id
            WHERE (? IS NULL OR ds.estado=?)`;
        const [[{total}], data] = await Promise.all([
            this.db.query('SELECT COUNT(*) total ' + desde, [estado, estado]),
            this.db.query(`SELECT ds.uuid,ds.estado,ds.motivo,ds.observacion_admin,ds.created_at,ds.revisado_at,ds.expira_at,
                d.uuid dispositivo_uuid,d.nombre dispositivo,d.tipo,u.usuario,c.nombres,c.apellidos
                ${desde} ORDER BY ds.id DESC LIMIT ? OFFSET ?`, [estado, estado, limit, offset]),
        ]);
        return respuestaDispositivo({ data, total: Number(total), current_page: page, per_page: limit,
            last_page: Math.max(1, Math.ceil(Number(total) / limit)) });
    }

    async solicitar(uuid: string, motivo: unknown, actor: ActorDispositivo) {
        const descripcion = this.texto(motivo, 250);
        return this.db.transaction(async manager => {
            const d = await this.buscar(manager, uuid, true);
            if (!estados.slice(0, 3).includes(d.estado)) throw new ConflictException('El dispositivo no admite solicitudes.');
            const [usuario] = await manager.query(`SELECT u.id FROM users u JOIN colaboradors c ON c.id=u.colaborador_id
                WHERE u.id=? AND u.estado=1 AND u.cliente_id IS NULL AND c.estado=1`, [actor.id]);
            if (!usuario) throw new ForbiddenException('Se requiere un colaborador activo.');
            const [existente] = await manager.query(`SELECT uuid FROM dispositivo_solicitudes WHERE dispositivo_id=? AND user_id=?
                AND estado='PENDIENTE' AND (expira_at IS NULL OR expira_at>NOW()) LIMIT 1`, [d.id, actor.id]);
            if (existente) return respuestaDispositivo({ uuid: existente.uuid, estado: 'PENDIENTE' });
            const solicitud = randomUUID();
            await manager.query(`INSERT INTO dispositivo_solicitudes (uuid,dispositivo_id,user_id,estado,motivo,expira_at,created_at,updated_at)
                VALUES (?,?,?,'PENDIENTE',?,NOW()+INTERVAL 7 DAY,NOW(),NOW())`, [solicitud,d.id,actor.id,descripcion]);
            await this.evento(manager,d.id,actor,'SOLICITUD_REGISTRADA','Solicitud enviada a administración.');
            return respuestaDispositivo({ uuid: solicitud, estado: 'PENDIENTE' });
        });
    }

    async resolver(uuid: string, body: Record<string, unknown>, actor: ActorDispositivo) {
        const aprobar = body.accion === 'APROBAR';
        if (!aprobar && body.accion !== 'RECHAZAR') throw new BadRequestException('Decisión inválida.');
        const motivo = this.texto(body.observacion_admin, 250);
        return this.db.transaction(async manager => {
            const [solicitud] = await manager.query(`SELECT ds.id,ds.user_id,ds.dispositivo_id,ds.estado,d.estado equipo_estado,
                (ds.expira_at IS NOT NULL AND ds.expira_at<=NOW()) vencida
                FROM dispositivo_solicitudes ds JOIN dispositivos d ON d.id=ds.dispositivo_id WHERE ds.uuid=? FOR UPDATE`, [uuid]);
            if (!solicitud) throw new NotFoundException('Solicitud no encontrada.');
            if (solicitud.estado !== 'PENDIENTE' || Number(solicitud.vencida) === 1) throw new ConflictException('Solicitud no disponible.');
            if (aprobar) {
                if (!estados.slice(0,3).includes(solicitud.equipo_estado)) throw new ConflictException('El dispositivo está suspendido o revocado.');
                const [usuario] = await manager.query(`SELECT u.id FROM users u JOIN colaboradors c ON c.id=u.colaborador_id
                    WHERE u.id=? AND u.estado=1 AND u.cliente_id IS NULL AND c.estado=1`, [solicitud.user_id]);
                if (!usuario) throw new ConflictException('El colaborador debe estar activo.');
                await manager.query(`UPDATE dispositivos SET estado='AUTORIZADO',autorizado_por=?,autorizado_at=NOW(),updated_at=NOW()
                    WHERE id=? AND estado<>'AUTORIZADO'`, [actor.id, solicitud.dispositivo_id]);
                await this.asignar(manager, solicitud.dispositivo_id, solicitud.user_id, true, actor.id);
            }
            const estado = aprobar ? 'APROBADA' : 'RECHAZADA';
            await manager.query(`UPDATE dispositivo_solicitudes SET estado=?,observacion_admin=?,revisado_por=?,revisado_at=NOW(),updated_at=NOW() WHERE id=?`,
                [estado,motivo,actor.id,solicitud.id]);
            await this.evento(manager,solicitud.dispositivo_id,actor,'SOLICITUD_' + estado, 'Solicitud ' + estado.toLowerCase() + ' por administración.');
            return respuestaDispositivo({ uuid, estado });
        });
    }
}
