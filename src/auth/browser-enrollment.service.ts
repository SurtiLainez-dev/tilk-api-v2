import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare } from 'bcryptjs';
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { DataSource } from 'typeorm';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const allowed = `JOIN dispositivos d ON d.id = i.dispositivo_id
    JOIN dispositivo_users du ON du.dispositivo_id = d.id AND du.user_id = i.user_id AND du.active = 1
    JOIN users u ON u.id = i.user_id AND u.estado = 1`;

@Injectable()
export class BrowserEnrollmentService {
    constructor(private readonly db: DataSource, private readonly config: ConfigService) {}

    origin(value: string | undefined) {
        const configured = (this.config.get<string>('TILK_BROWSER_ORIGINS') ?? '').split(',').map(s => s.trim());
        if (!value || !configured.includes(value)) throw new ForbiddenException('Origen de inscripción no autorizado');
        const url = new URL(value);
        if (url.origin !== value || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost'))) {
            throw new ServiceUnavailableException('Configura un origen HTTPS válido para la inscripción');
        }
        return url.origin;
    }

    async invite(origin: string, device: string, userId: number, admin: number) {
        const token = random();
        const id = randomUUID();
        await this.db.transaction(async manager => {
            const [row] = await manager.query(
                "SELECT id FROM dispositivos WHERE uuid = ? AND estado IN ('DETECTADO','PENDIENTE','AUTORIZADO') FOR UPDATE", [device],
            );
            if (!row) throw new NotFoundException('Equipo no disponible para inscripción');
            const [assignment] = await manager.query(`
                SELECT 1 FROM dispositivo_users du
                JOIN users u ON u.id = du.user_id AND u.estado = 1
                WHERE du.dispositivo_id = ? AND du.user_id = ? AND du.active = 1
            `, [row.id, userId]);
            if (!assignment) throw new BadRequestException('El usuario debe tener acceso permitido en este equipo');
            await manager.query(`UPDATE tilk_inscripciones_navegador SET estado = 'REVOCADO'
                WHERE dispositivo_id = ? AND user_id = ? AND origen = ? AND estado = 'INVITADO'`, [row.id, userId, origin]);
            await manager.query(`INSERT INTO tilk_inscripciones_navegador
                (id, dispositivo_id, user_id, creado_por, token_hash, origen, expira_at)
                VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP() + INTERVAL 15 MINUTE)`, [id, row.id, userId, admin, digest(token), origin]);
            await manager.query(`INSERT INTO dispositivo_eventos (dispositivo_id,user_id,evento,resultado,descripcion)
                VALUES (?,?,'NAVEGADOR_ENLACE_GENERADO','OK','Se generó una invitación de navegador.')`, [row.id, admin]);
        });
        return { enlace: origin + '/inscribir-equipo#' + token };
    }

    async list(origin: string, device: string) {
        const solicitudes = await this.db.query(`SELECT i.id, i.estado, i.navegador, i.registrado_at, u.usuario
            FROM tilk_inscripciones_navegador i JOIN dispositivos d ON d.id = i.dispositivo_id
            JOIN users u ON u.id = i.user_id WHERE d.uuid = ? AND i.origen = ?
                AND i.estado IN ('PENDIENTE','AUTORIZADO') ORDER BY i.registrado_at DESC`, [device, origin]);
        const usuarios = await this.db.query(`
            SELECT u.id, u.usuario FROM dispositivos d
            JOIN dispositivo_users du ON du.dispositivo_id = d.id AND du.active = 1
            JOIN users u ON u.id = du.user_id AND u.estado = 1
            WHERE d.uuid = ? ORDER BY u.usuario, u.id
        `, [device]);
        return { solicitudes, usuarios: usuarios.map((u: { id: string; usuario: string }) => ({ id: Number(u.id), usuario: u.usuario })) };
    }

    async register(origin: string, body: { token: string; email: string; password: string; clave: string; firma: string }, agent: string) {
        const tokenHash = digest(body.token);
        const [row] = await this.db.query(`SELECT i.id,i.dispositivo_id,i.user_id,u.password FROM tilk_inscripciones_navegador i ${allowed}
            WHERE i.token_hash = ? AND i.origen = ? AND i.estado = 'INVITADO'
              AND i.expira_at > UTC_TIMESTAMP() AND u.email = ? AND d.estado IN ('DETECTADO','PENDIENTE','AUTORIZADO')`, [tokenHash, origin, body.email]);
        if (!row || !await compare(body.password, String(row.password).replace(/^\$2y\$/, '$2b$'))) {
            throw new UnauthorizedException('La invitación venció o los datos de la cuenta no coinciden');
        }
        this.checkSignature(body.clave, body.firma, ['tilk-inscripcion-v1', origin, body.token]);
        return this.db.transaction(async manager => {
            const result = await manager.query(`UPDATE tilk_inscripciones_navegador i ${allowed}
                SET i.estado = 'PENDIENTE', i.clave_publica = ?, i.navegador = ?, i.registrado_at = UTC_TIMESTAMP()
                WHERE i.id = ? AND i.estado = 'INVITADO' AND i.expira_at > UTC_TIMESTAMP()
                  AND d.estado IN ('DETECTADO','PENDIENTE','AUTORIZADO')`, [body.clave, agent.slice(0, 255), row.id]);
            if (result.affectedRows !== 1) throw new ConflictException('La invitación ya no está disponible');
            await manager.query(`INSERT INTO dispositivo_eventos (dispositivo_id,user_id,evento,resultado,descripcion,user_agent)
                VALUES (?,?,'NAVEGADOR_REGISTRADO','OK','Registro de navegador enviado a revisión.',?)`,
            [row.dispositivo_id, row.user_id, agent.slice(0, 255)]);
            return { id: row.id };
        });
    }

    async decision(origin: string, id: string, approve: boolean, admin: number) {
        return this.db.transaction(async manager => {
            const [row] = await manager.query(`SELECT i.dispositivo_id AS deviceId, i.estado, d.estado AS deviceState
                FROM tilk_inscripciones_navegador i ${allowed} WHERE i.id = ? AND i.origen = ? FOR UPDATE`, [id, origin]);
            if (!row || !['PENDIENTE', 'AUTORIZADO'].includes(row.estado)
                || (approve && !['DETECTADO', 'PENDIENTE', 'AUTORIZADO'].includes(row.deviceState))) {
                throw new NotFoundException('Solicitud no disponible');
            }
            const estado = approve ? 'AUTORIZADO' : 'REVOCADO';
            if (row.estado === estado) return { ok: true };
            await manager.query(`UPDATE tilk_inscripciones_navegador
                SET estado = ?, autorizado_at = IF(?, UTC_TIMESTAMP(), autorizado_at) WHERE id = ?`, [estado, approve, id]);
            if (approve && row.deviceState !== 'AUTORIZADO') {
                await manager.query(`UPDATE dispositivos SET estado = 'AUTORIZADO',
                    autorizado_por = ?, autorizado_at = NOW(), updated_at = NOW() WHERE id = ?`, [admin, row.deviceId]);
            }
            await manager.query(`INSERT INTO dispositivo_eventos (dispositivo_id, user_id, evento, resultado, metadata)
                VALUES (?, ?, ?, 'EXITOSO', JSON_OBJECT('inscripcion_id', ?))`, [
                row.deviceId, admin, approve ? 'NAVEGADOR_AUTORIZADO' : 'NAVEGADOR_REVOCADO', id,
            ]);
            return { ok: true };
        });
    }

    async challenge(origin: string, id: string) {
        const reto = random();
        const result = await this.db.query(`INSERT INTO tilk_pruebas_navegador (reto_hash, inscripcion_id, expira_at)
            SELECT ?, i.id, UTC_TIMESTAMP() + INTERVAL 2 MINUTE FROM tilk_inscripciones_navegador i ${allowed}
            WHERE i.id = ? AND i.origen = ? AND i.estado = 'AUTORIZADO'
              AND d.estado = 'AUTORIZADO'`, [digest(reto), id, origin]);
        if (result.affectedRows !== 1) throw new ForbiddenException('Este navegador todavía no tiene acceso');
        return { reto };
    }

    async prove(origin: string, id: string, reto: string, firma: string) {
        const retoHash = digest(reto);
        const [row] = await this.db.query(`SELECT i.user_id, i.clave_publica FROM tilk_inscripciones_navegador i ${allowed}
            JOIN tilk_pruebas_navegador p ON p.inscripcion_id = i.id AND p.expira_at > UTC_TIMESTAMP()
            WHERE i.id = ? AND i.origen = ? AND i.estado = 'AUTORIZADO' AND p.reto_hash = ?
              AND d.estado = 'AUTORIZADO'`, [id, origin, retoHash]);
        if (!row) throw new ForbiddenException('El navegador o su reto no están autorizados');
        this.checkSignature(row.clave_publica, firma, ['tilk-acceso-v1', origin, id, reto]);
        const result = await this.db.query(`DELETE p FROM tilk_pruebas_navegador p
            JOIN tilk_inscripciones_navegador i ON i.id = p.inscripcion_id
            WHERE p.reto_hash = ? AND i.id = ? AND i.estado = 'AUTORIZADO' AND p.expira_at > UTC_TIMESTAMP()`, [retoHash, id]);
        if (result.affectedRows !== 1) throw new ForbiddenException('El reto ya se utilizó');
        return { userId: Number(row.user_id) };
    }

    async bind(origin: string, id: string, userId: number, token: string, key: string | undefined) {
        const secret = this.config.get<string>('TILK_BROWSER_PROOF_SECRET');
        if (!secret || secret.length < 32 || !key
            || !timingSafeEqual(Buffer.from(digest(secret)), Buffer.from(digest(key)))) {
            throw new ForbiddenException('Origen de sesión no autorizado');
        }
        const result = await this.db.query(`INSERT INTO tilk_sesiones_navegador (token_hash, inscripcion_id, expira_at)
            SELECT ?, i.id, UTC_TIMESTAMP() + INTERVAL 1 HOUR FROM tilk_inscripciones_navegador i ${allowed}
            WHERE i.id = ? AND i.origen = ? AND i.user_id = ? AND i.estado = 'AUTORIZADO'
                AND d.estado = 'AUTORIZADO'`, [digest(token), id, origin, userId]);
        if (result.affectedRows !== 1) throw new ForbiddenException('La autorización del navegador ya no está vigente');
        return { ok: true };
    }

    async assertBound(id: string, token: string) {
        const [row] = await this.db.query(`SELECT 1 FROM tilk_sesiones_navegador
            WHERE token_hash = ? AND inscripcion_id = ? AND expira_at > UTC_TIMESTAMP()`, [digest(token), id]);
        if (!row) throw new UnauthorizedException('La sesión no pertenece a este navegador');
    }

    private checkSignature(clave: string, firma: string, payload: string[]) {
        try {
            const key = createPublicKey({ key: Buffer.from(clave, 'base64url'), format: 'der', type: 'spki' });
            if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
                && verify('sha256', Buffer.from(JSON.stringify(payload)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(firma, 'base64url'))) return;
        } catch {
            // La clave y la firma llegan del navegador.
        }
        throw new ForbiddenException('La firma de este navegador es inválida');
    }
}
