import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { BASE_QR_RECIBO, urlQrRecibo } from '../../common/helpers/recibo-qr.helper.js';
import { TelefonosClientesEntity } from '../../database/entities/telefonos_clientes.entity.js';
import { VerificarDocumentosQrService } from '../auth-documentos/verificar-documentos-qr.service.js';
import { ChatwootService } from '../whatsapp/services/chatwoot.service.js';
import { MailService } from '../../common/mail/mail.service.js';

type Recibo = {
    id: string;
    codigo: string;
    total: number;
    cliente_id: string;
    cliente: string;
    email: string | null;
    cuenta: string | null;
};

@Injectable()
export class CajaRecibosWhatsappService {
    constructor(
        private readonly db: DataSource,
        @InjectRepository(TelefonosClientesEntity)
        private readonly telefonos: Repository<TelefonosClientesEntity>,
        private readonly qr: VerificarDocumentosQrService,
        private readonly chatwoot: ChatwootService,
        private readonly mail: MailService,
    ) {}

    private async recibo(codigo: string, caja: string, usuario: string): Promise<Recibo> {
        const [recibo] = await this.db.query<Recibo[]>(`
            SELECT r.id, r.codigo, r.total, c.id AS cliente_id,
                   CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente,
                   c.email, v.cod AS cuenta
            FROM recibos r
            JOIN historial_cajas hc ON hc.recibo_id = r.id AND hc.cajas_id = r.caja_id AND hc.tipo = 0
            LEFT JOIN ventas v ON v.id = r.venta_id AND hc.tipo_documento = 2
            LEFT JOIN anticipo_clientes a ON a.recibo_id = r.id AND hc.tipo_documento = 5
            JOIN clientes c ON c.id = COALESCE(v.cliente_id, a.cliente_id)
            WHERE r.codigo = ? AND r.caja_id = ? AND r.user_id = ?
              AND hc.tipo_documento IN (2, 5)
            LIMIT 1
        `, [codigo, caja, usuario]);

        if (!recibo) throw new NotFoundException('No se encontró el recibo en esta caja.');
        return recibo;
    }

    private async destinatarios(clienteId: string) {
        const filas = await this.telefonos.find({
            where: { cliente_id: clienteId },
            order: { is_principal: 'DESC', id: 'ASC' },
        });
        return filas.map(fila => {
            const pais = fila.cod_pais?.replace(/\D/g, '') ?? '';
            const digitos = fila.tel.replace(/\D/g, '');
            const internacional = fila.tel.trim().startsWith('+')
                ? digitos
                : fila.tel.trim().startsWith('00') ? digitos.slice(2) : pais + digitos;
            const numero = '+' + internacional;
            return {
                id: String(fila.id),
                numero,
                detalle: fila.detalle,
                principal: Number(fila.is_principal) === 1,
                disponible: /^\+[1-9]\d{6,14}$/.test(numero) && digitos.length > 0
                    && Boolean(pais || /^\s*(\+|00)/.test(fila.tel)),
                requiere_autorizacion: fila.mensajes_whatsaap === 0 || fila.notificaciones === 0,
            };
        });
    }

    async listar(codigo: string, caja: string, usuario: string) {
        const recibo = await this.recibo(codigo, caja, usuario);
        return this.destinatarios(recibo.cliente_id);
    }

    async enviarCorreoPosteo(codigo: string, caja: string, usuario: string) {
        const recibo = await this.recibo(codigo, caja, usuario);
        if (!recibo.cuenta) throw new BadRequestException('El recibo no corresponde a Postear cuentas.');
        const telefonos = await this.destinatarios(recibo.cliente_id);
        if (telefonos.some(telefono => telefono.principal)) {
            throw new BadRequestException('Este cliente tiene un teléfono principal registrado.');
        }
        const email = recibo.email?.trim();
        if (!email || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
            throw new BadRequestException('El cliente no tiene un correo electrónico válido registrado.');
        }
        const token = await this.db.transaction(manager => this.token(manager, recibo, usuario));
        await this.mail.enviarReciboPosteo(email, {
            cliente: recibo.cliente,
            monto: Number(recibo.total).toLocaleString('es-HN', { style: 'currency', currency: 'HNL' }),
            cuenta: recibo.cuenta,
            codigo: recibo.codigo,
            url: urlQrRecibo(token),
        });
        return { success: true };
    }

    private async token(manager: EntityManager, recibo: Recibo, usuario: string) {
        await manager.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [recibo.id]);
        const [existente] = await manager.query<Array<{ token: string }>>(`
            SELECT token FROM verificacion_documentos
            WHERE referencia = ? ORDER BY id DESC LIMIT 1
        `, [recibo.codigo]);
        if (existente?.token?.trim()) return existente.token.trim();

        const creado = await this.qr.registrar(manager, {
            url_verificacion: `cajas/recibos/usuario=SURTI-CREDITOS/recibo=${recibo.codigo}/`,
            referencia: recibo.codigo,
            detalle: `RECIBO DE PAGO POR UN TOTAL DE L. ${Number(recibo.total).toFixed(2)}`,
            tipo: 'RECIBO_POSTEO',
            autor: usuario,
        });
        return creado.token;
    }

    async enviar(codigo: string, caja: string, usuario: string, telefonoId: unknown, autorizacion: unknown, automatico = false) {
        if (typeof telefonoId !== 'string' || !/^[1-9]\d*$/.test(telefonoId)) {
            throw new BadRequestException('Selecciona un teléfono del cliente.');
        }
        const recibo = await this.recibo(codigo, caja, usuario);
        const telefonos = await this.destinatarios(recibo.cliente_id);
        const destino = telefonos.find(telefono => telefono.id === telefonoId && telefono.disponible);
        if (!destino) throw new BadRequestException('El teléfono seleccionado no está disponible para WhatsApp.');
        if (automatico && !destino.principal) {
            throw new BadRequestException('El teléfono principal del cliente cambió antes del envío.');
        }
        if (destino.requiere_autorizacion && autorizacion !== true) {
            throw new BadRequestException(automatico
                ? 'El teléfono principal requiere autorización para recibir el recibo por WhatsApp.'
                : 'Confirma que el cliente autorizó el envío de este recibo por WhatsApp.');
        }

        const token = await this.db.transaction(manager => this.token(manager, recibo, usuario));
        const monto = Number(recibo.total).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
        return this.chatwoot.enviarRecibo({
            numero: destino.numero,
            nombreContacto: [destino.detalle?.trim(), recibo.cliente.trim()].filter(Boolean).join(' - '),
            codigo: recibo.codigo,
            monto,
            sufijo: urlQrRecibo(token).slice(BASE_QR_RECIBO.length),
        });
    }
}
