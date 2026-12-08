import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, X509Certificate } from 'node:crypto';
import { spawn } from 'node:child_process';
import { DataSource, EntityManager } from 'typeorm';
import { TilkSignerService } from './tilk-signer.service.js';
import { DispositivosService, respuestaDispositivo, type ActorDispositivo } from './dispositivos.service.js';

const vigencia = 90;
const resumen = 'uuid,serial,fingerprint_sha256,estado,emitido_at,activado_at,expira_at,revocado_at,motivo_revocacion,created_at';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function resumenCertificado({ certificado_pem, ...datos }: { certificado_pem: string } & Record<string, unknown>) {
    try {
        const certificado = new X509Certificate(certificado_pem);
        return {
            ...datos,
            emitido_at: new Date(certificado.validFrom).toISOString(),
            expira_at: new Date(certificado.validTo).toISOString(),
        };
    } catch {
        return datos;
    }
}

@Injectable()
export class CertificadosDispositivoService {
    constructor(private readonly db: DataSource, private readonly equipos: DispositivosService,
        private readonly signer: TilkSignerService, private readonly config: ConfigService) {}

    async verificarAcceso(clave?: string, verificacion?: string, pem?: string) {
        const secreto = this.config.get<string>('TILK_DEVICE_ACCESS_PROXY_SECRET');
        const prohibido = () => new ForbiddenException('Dispositivo no registrado o no autorizado.');
        if (!secreto || secreto.length < 32 || !clave || clave.length > 256 ||
            !timingSafeEqual(Buffer.from(hash(secreto)), Buffer.from(hash(clave))) ||
            verificacion !== 'SUCCESS' || !pem || pem.length > 8192) {
            throw prohibido();
        }

        let certificado: X509Certificate;
        try {
            certificado = new X509Certificate(decodeURIComponent(pem));
        } catch {
            throw prohibido();
        }
        const ahora = Date.now();
        if (certificado.ca || !(Date.parse(certificado.validFrom) <= ahora && ahora < Date.parse(certificado.validTo))) {
            throw prohibido();
        }

        const [autorizado] = await this.db.query(`SELECT 1 FROM dispositivo_certificados c
            JOIN dispositivos d ON d.id=c.dispositivo_id
            WHERE c.fingerprint_sha256=? AND c.estado IN ('EMITIDO','ACTIVO')
            AND c.revocado_at IS NULL AND c.expira_at>NOW() AND d.estado='AUTORIZADO'
            LIMIT 1`, [certificado.fingerprint256.replaceAll(':', '').toLowerCase()]);
        if (!autorizado) throw prohibido();
    }

    async certificados(uuid: string) {
        const d = await this.equipos.buscar(this.db.manager, uuid);
        const certificados = await this.db.query(`SELECT ${resumen},certificado_pem FROM dispositivo_certificados WHERE dispositivo_id=? ORDER BY id DESC`, [d.id]);
        return respuestaDispositivo({ dispositivo_uuid: uuid, dispositivo_estado: d.estado, certificados: certificados.map(resumenCertificado) });
    }

    async certificado(uuid: string, certificado: string, descargar = false) {
        const d = await this.equipos.buscar(this.db.manager, uuid);
        const [fila] = await this.db.query(`SELECT ${descargar ? 'certificado_pem,estado,expira_at' : resumen + ',certificado_pem'}
            FROM dispositivo_certificados WHERE dispositivo_id=? AND uuid=?`, [d.id, certificado]);
        if (!fila) throw new NotFoundException('Certificado no encontrado.');
        if (descargar && (!['EMITIDO','ACTIVO'].includes(fila.estado) || new Date(fila.expira_at).getTime() <= Date.now())) {
            throw new ConflictException('El certificado no está vigente.');
        }
        return descargar ? fila : resumenCertificado(fila);
    }

    async revocar(uuid: string, certificado: string, motivo: unknown, actor: ActorDispositivo) {
        const descripcion = this.equipos.texto(motivo, 250, true);
        return this.db.transaction(async manager => {
            const d = await this.equipos.buscar(manager, uuid, true);
            const resultado = await manager.query(`UPDATE dispositivo_certificados
                SET estado='REVOCADO',revocado_at=NOW(),revocado_por=?,motivo_revocacion=?,updated_at=NOW()
                WHERE dispositivo_id=? AND uuid=? AND estado IN ('EMITIDO','ACTIVO')`, [actor.id,descripcion,d.id,certificado]);
            if (resultado.affectedRows !== 1) throw new ConflictException('El certificado no está disponible para revocar.');
            await this.equipos.evento(manager,d.id,actor,'CERTIFICADO_REVOCADO',descripcion!);
            return respuestaDispositivo(null, 'Certificado revocado.');
        });
    }

    async enlace(uuid: string, actor: ActorDispositivo) {
        const token = randomBytes(32).toString('hex');
        return this.db.transaction(async manager => {
            const d = await this.equipos.buscar(manager, uuid, true);
            await this.validarEquipo(manager, d);
            await manager.query(`UPDATE dispositivo_inscripciones SET estado='CANCELADA',updated_at=NOW()
                WHERE dispositivo_id=? AND estado='PENDIENTE'`, [d.id]);
            await manager.query(`INSERT INTO dispositivo_inscripciones (uuid,dispositivo_id,token_hash,estado,creado_por,expira_at,created_at,updated_at)
                VALUES (?,?,?,'PENDIENTE',?,NOW()+INTERVAL 15 MINUTE,NOW(),NOW())`, [randomUUID(),d.id,hash(token),actor.id]);
            await this.equipos.evento(manager,d.id,actor,'INSCRIPCION_ENLACE_GENERADO','Se generó un enlace temporal de inscripción.');
            return respuestaDispositivo({ token, expira_at: new Date(Date.now()+900000).toISOString() }, 'Enlace de inscripción generado.');
        });
    }

    private async validarEquipo(manager: EntityManager, equipo: { id: string; estado: string }) {
        if (equipo.estado !== 'AUTORIZADO') throw new ConflictException('El dispositivo debe estar autorizado.');
        const [usuario] = await manager.query(`SELECT 1 FROM dispositivo_users du JOIN users u ON u.id=du.user_id
            WHERE du.dispositivo_id=? AND du.active=1 AND u.estado=1 LIMIT 1`, [equipo.id]);
        if (!usuario) throw new ConflictException('El dispositivo requiere al menos un usuario autorizado.');
        const [activo] = await manager.query(`SELECT 1 FROM dispositivo_certificados
            WHERE dispositivo_id=? AND estado IN ('EMITIDO','ACTIVO') AND expira_at>NOW() LIMIT 1`, [equipo.id]);
        if (activo) throw new ConflictException('El dispositivo ya tiene un certificado vigente.');
    }

    private async inscripcion(manager: EntityManager, token: string, bloquear = false) {
        if (!/^[a-f0-9]{64}$/i.test(token)) throw new NotFoundException('Enlace de inscripción inválido.');
        const [referencia] = await manager.query(`SELECT d.uuid dispositivo_uuid
            FROM dispositivo_inscripciones i JOIN dispositivos d ON d.id=i.dispositivo_id
            WHERE i.token_hash=? AND i.estado='PENDIENTE' AND i.consumido_at IS NULL AND i.expira_at>NOW()`, [hash(token)]);
        if (!referencia) throw new NotFoundException('El enlace de inscripción venció o ya se utilizó.');
        const { id, ...dispositivo } = await this.equipos.buscar(manager, referencia.dispositivo_uuid, bloquear);
        const [fila] = await manager.query(`SELECT id,uuid,creado_por,expira_at,dispositivo_id
            FROM dispositivo_inscripciones WHERE token_hash=? AND dispositivo_id=?
            AND estado='PENDIENTE' AND consumido_at IS NULL AND expira_at>NOW()` +
            (bloquear ? ' FOR UPDATE' : ''), [hash(token), id]);
        if (!fila) throw new NotFoundException('El enlace de inscripción venció o ya se utilizó.');
        await this.validarEquipo(manager, { id, estado: dispositivo.estado });
        return { fila, dispositivo };
    }

    async validar(token: string) {
        const { fila, dispositivo } = await this.inscripcion(this.db.manager, token);
        return respuestaDispositivo({ inscripcion_uuid: fila.uuid, expira_at: fila.expira_at, dispositivo,
            certificado: { vigencia_dias: vigencia, requiere_csr: true, clave_privada_en_dispositivo: true } });
    }

    async emitir(token: string, csr: unknown, contexto: { ip?: string; navegador?: string }) {
        const solicitud = this.validarFormato(csr);
        return this.db.transaction(async manager => {
            const { fila, dispositivo } = await this.inscripcion(manager, token, true);
            const data = await this.firmarYGuardar(manager, fila.dispositivo_id, dispositivo.uuid, solicitud,
                { id: Number(fila.creado_por), ...contexto });
            await manager.query(`UPDATE dispositivo_inscripciones SET estado='CONSUMIDA',consumido_at=NOW(),updated_at=NOW() WHERE id=?`, [fila.id]);
            return data;
        });
    }

    async emitirAdmin(uuid: string, csr: unknown, actor: ActorDispositivo) {
        const solicitud = this.validarFormato(csr);
        return this.db.transaction(async manager => {
            const d = await this.equipos.buscar(manager, uuid, true);
            await this.validarEquipo(manager, d);
            return this.firmarYGuardar(manager, d.id, uuid, solicitud, actor);
        });
    }

    private validarFormato(csr: unknown) {
        if (typeof csr !== 'string' || csr.length > 32768 ||
            !/^-----BEGIN CERTIFICATE REQUEST-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE REQUEST-----$/.test(csr.trim())) {
            throw new BadRequestException('La solicitud CSR no tiene un formato válido.');
        }
        return csr.trim();
    }

    private claveCsr(csr: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const proc = spawn('openssl', ['req','-verify','-pubkey','-noout'], { stdio: ['pipe','pipe','ignore'] });
            const timeout = setTimeout(() => proc.kill(), 4000);
            let clave = '';
            proc.stdout.setEncoding('utf8').on('data', chunk => { clave += chunk; });
            proc.stdin.on('error', () => {});
            proc.once('error', () => { clearTimeout(timeout); reject(new ServiceUnavailableException('No está disponible el validador de certificados.')); });
            proc.once('close', code => {
                clearTimeout(timeout);
                if (code === 0 && clave.includes('BEGIN PUBLIC KEY')) resolve(clave.trim());
                else reject(new BadRequestException('La firma del CSR no es válida.'));
            });
            proc.stdin.end(csr);
        });
    }

    private async firmarYGuardar(manager: EntityManager, id: string, uuid: string, csr: string, actor: ActorDispositivo) {
        const clave = await this.claveCsr(csr);
        const pem = await this.signer.firmar(csr, uuid, vigencia);
        let cert: X509Certificate;
        try { cert = new X509Certificate(pem); }
        catch { throw new ServiceUnavailableException('Tilk Signer devolvió un certificado inválido.'); }
        const expira = new Date(cert.validTo);
        const ahora = Date.now();
        const claveCertificado = cert.publicKey.export({ type: 'spki', format: 'der' });
        const claveSolicitud = createPublicKey(clave).export({ type: 'spki', format: 'der' });
        if (cert.ca || !claveCertificado.equals(claveSolicitud) ||
            !Number.isFinite(expira.getTime()) || expira.getTime() <= ahora ||
            expira.getTime() > ahora + (vigencia + 1) * 86400000 ||
            Date.parse(cert.validFrom) > ahora + 60000) {
            throw new ServiceUnavailableException('El certificado del firmador no corresponde a la solicitud.');
        }
        const certificadoUuid = randomUUID();
        await manager.query(`INSERT INTO dispositivo_certificados
            (uuid,dispositivo_id,serial,fingerprint_sha256,certificado_pem,estado,emitido_por,emitido_at,expira_at,created_at,updated_at)
            VALUES (?,?,?,?,?,'EMITIDO',?,NOW(),?,NOW(),NOW())`,
        [certificadoUuid,id,cert.serialNumber,cert.fingerprint256.replaceAll(':','').toLowerCase(),pem,actor.id,expira]);
        await this.equipos.evento(manager,id,actor,'CERTIFICADO_EMITIDO','Certificado emitido correctamente.');
        return respuestaDispositivo({ certificado_uuid: certificadoUuid, certificado_pem: pem, expira_at: expira.toISOString() }, 'Certificado emitido.');
    }
}
