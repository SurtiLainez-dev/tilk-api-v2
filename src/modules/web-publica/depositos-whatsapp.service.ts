import { BadRequestException, ConflictException, GoneException, Injectable, Logger } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { SpacesService } from '../spaces/spaces.service.js';
import { PREFIJO_DEPOSITOS } from '../caja/depositos-clientes.service.js';

export const MAX_COMPROBANTE_BYTES = 4 * 1024 * 1024;

@Injectable()
export class DepositosWhatsappService {
    private readonly logger = new Logger(DepositosWhatsappService.name);

    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    async crearEnlace(manager: EntityManager, clienteId: string) {
        const token = randomBytes(32).toString('hex');
        await manager.query(`
            INSERT INTO depositos_whatsapp_enlaces (token_hash, cliente_id, expira_at)
            VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL 20 MINUTE)
        `, [this.hash(token), clienteId]);
        return 'https://surtilainez.com/utilidades/depositos/nuevo#' + token;
    }

    private hash(token: string | undefined) {
        if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new GoneException('El enlace de depósito venció o no es válido.');
        return createHash('sha256').update(token).digest();
    }

    private async enlace(manager: EntityManager, hash: Buffer, bloquear = false) {
        const [fila] = await manager.query<Array<{
            cliente_id: string; deposito_id: string | null; cliente: string;
        }>>(`
            SELECT CAST(e.cliente_id AS CHAR) AS cliente_id, CAST(e.deposito_id AS CHAR) AS deposito_id,
                   TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)) AS cliente
            FROM depositos_whatsapp_enlaces e JOIN clientes c ON c.id = e.cliente_id
            WHERE e.token_hash = ? AND e.expira_at > UTC_TIMESTAMP()
            ${bloquear ? 'FOR UPDATE' : ''}
        `, [hash]);
        if (!fila) throw new GoneException('El enlace de depósito venció o no es válido.');
        if (fila.deposito_id) throw new ConflictException('Este enlace ya se usó para enviar un depósito.');
        return fila;
    }

    async consultar(token?: string) {
        const { cliente } = await this.enlace(this.db.manager, this.hash(token));
        return { cliente };
    }

    async registrar(token: string | undefined, body: Record<string, unknown>, comprobante?: Express.Multer.File) {
        const hash = this.hash(token);
        await this.enlace(this.db.manager, hash);
        const monto = typeof body.monto === 'string' ? body.monto.trim() : '';
        const fecha = typeof body.fecha_deposito === 'string' ? body.fecha_deposito : '';
        const observacion = typeof body.observacion === 'string' ? body.observacion.trim() : '';
        const dia = new Date(fecha + 'T00:00:00Z');
        if (!/^\d{1,7}(\.\d{1,2})?$/.test(monto) || Number(monto) <= 0 ||
            !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(dia.getTime()) ||
            dia.toISOString().slice(0, 10) !== fecha || fecha > fechaHonduras().fecha ||
            !observacion || observacion.length > 255) {
            throw new BadRequestException('Revisa el monto, la fecha y las cuentas indicadas.');
        }
        const archivo = comprobante?.buffer;
        if (!archivo?.length || archivo.length > MAX_COMPROBANTE_BYTES) {
            throw new BadRequestException('Adjunta un comprobante de hasta 4 MB.');
        }
        const tipo = this.tipoArchivo(archivo);
        const referencia = 'WA-' + randomUUID();
        const key = PREFIJO_DEPOSITOS + randomUUID() + '.' + tipo.extension;
        const bucket = this.spaces.getBucket();
        const storage = this.spaces.getCliente();
        await storage.send(new PutObjectCommand({
            Bucket: bucket, Key: key, Body: archivo, ContentType: tipo.mime, ACL: 'private',
        }));
        try {
            await this.db.transaction(async manager => {
                const { cliente_id } = await this.enlace(manager, hash, true);
                const resultado = await manager.query(`
                    INSERT INTO depositos_clientes
                        (cliente_id, origen, fecha_deposito, monto, monto_actual, referencia,
                         observacion, file, estado, created_at, updated_at)
                    VALUES (?, 'WHATSAPP', ?, ?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `, [cliente_id, fecha, monto, monto, referencia, observacion, key]);
                await manager.query('UPDATE depositos_whatsapp_enlaces SET deposito_id = ? WHERE token_hash = ?',
                    [String(resultado.insertId), hash]);
            });
        } catch (error) {
            await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => {
                this.logger.error('No se pudo limpiar un comprobante de WhatsApp sin registro.');
            });
            throw error;
        }
        return { referencia };
    }

    private tipoArchivo(archivo: Buffer) {
        if (archivo.subarray(0, 5).toString('ascii') === '%PDF-') return { extension: 'pdf', mime: 'application/pdf' };
        if (archivo.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { extension: 'png', mime: 'image/png' };
        if (archivo.subarray(0, 3).toString('hex') === 'ffd8ff') return { extension: 'jpg', mime: 'image/jpeg' };
        throw new BadRequestException('Adjunta un comprobante en PDF, JPG o PNG.');
    }
}
