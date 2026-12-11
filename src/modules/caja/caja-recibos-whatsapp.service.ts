import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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
    venta_id: string | null;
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
                   c.email, v.cod AS cuenta, v.id AS venta_id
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
        if (!automatico && destino.requiere_autorizacion && autorizacion !== true) {
            throw new BadRequestException('Confirma que el cliente autorizó el envío de este recibo por WhatsApp.');
        }

        return this.registrarEnvio(recibo, destino, usuario, automatico, randomUUID());
    }

    private async registrarEnvio(
        recibo: Recibo, destino: Awaited<ReturnType<CajaRecibosWhatsappService['destinatarios']>>[number],
        usuario: string, automatico: boolean, operacion: string, anterior: string | null = null,
    ) {
        const token = await this.db.transaction(manager => this.token(manager, recibo, usuario));
        const monto = Number(recibo.total).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        });
        try {
            await this.db.query(`
            INSERT INTO notificaciones_salientes
                (cliente_id, telefono_cliente_id, numero_destino, tipo, canal, origen, usuario_id,
                 recibo_id, venta_id, reenviada_de_id, clave_idempotencia, plantilla, contenido, estado, proveedor,
                 creada_at, actualizada_at)
            VALUES (?, ?, ?, 'PAGO', 'WHATSAPP', ?, ?, ?, ?, ?, ?, 'notificacion_pago', ?, 'EN_PROCESO', 'CHATWOOT',
                    UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
            `, [recibo.cliente_id, destino.id, destino.numero, automatico ? 'SISTEMA' : 'USUARIO', automatico ? null : usuario,
                recibo.id, recibo.venta_id, anterior, operacion, `Recibo ${recibo.codigo} por L ${monto}`]);
        } catch (error) {
            if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
                throw new ConflictException('Esta solicitud de envío ya se procesó o está en curso.');
            }
            throw error;
        }
        let resultado: Awaited<ReturnType<ChatwootService['enviarRecibo']>>;
        try {
            resultado = await this.chatwoot.enviarRecibo({
                numero: destino.numero,
                nombreContacto: [destino.detalle?.trim(), recibo.cliente.trim()].filter(Boolean).join(' - '),
                codigo: recibo.codigo,
                monto,
                sufijo: urlQrRecibo(token).slice(BASE_QR_RECIBO.length),
                notificacionAutomatica: automatico,
            });
        } catch (error) {
            await this.db.query(`
                UPDATE notificaciones_salientes SET estado = 'SIN_CONFIRMAR', error_detalle = ?
                WHERE clave_idempotencia = ?
            `, ['Chatwoot no confirmó el envío. Revisa la conversación antes de reenviar.', operacion]);
            throw error;
        }
        await this.db.query(`
            UPDATE notificaciones_salientes
            SET estado = 'ENVIADA', cuenta_proveedor_id = ?, conversacion_proveedor_id = ?,
                mensaje_proveedor_id = ?, agente_proveedor_id = ?, idioma = ?, contenido = ?,
                error_detalle = ?, enviada_at = UTC_TIMESTAMP(3)
            WHERE clave_idempotencia = ?
        `, [resultado.cuenta_id, resultado.conversacion_id, resultado.mensaje_id, resultado.agente_id,
            resultado.idioma, resultado.contenido, resultado.error_gestion, operacion]);
        if (resultado.conversacion_resuelta) {
            await this.db.query(`
                UPDATE consultas_saldo_whatsapp
                SET paso = 'INICIO', cliente_id = NULL, venta_id = NULL, intentos = 0
                WHERE conversacion_id = ? AND ultimo_mensaje_id < ?
            `, [resultado.conversacion_id, resultado.mensaje_id]);
        }
        return { mensaje_id: resultado.mensaje_id };
    }

    async listarNotificaciones(antes?: string) {
        if (antes !== undefined && !/^[1-9]\d{0,19}$/.test(antes)) throw new BadRequestException('Página inválida.');
        const filas = await this.db.query<Array<Record<string, unknown> & { id: string }>>(`
            SELECT CAST(n.id AS CHAR) AS id, CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente,
                   CAST(n.usuario_id AS CHAR) AS usuario_id, u.usuario, n.numero_destino,
                   n.tipo, n.canal, n.origen, n.estado, n.contenido, n.error_detalle,
                   DATE_FORMAT(n.creada_at, '%Y-%m-%dT%H:%i:%sZ') AS creada_at,
                   CAST(n.agente_proveedor_id AS CHAR) AS agente_id,
                   CAST(n.reenviada_de_id AS CHAR) AS reenviada_de_id,
                   (n.tipo = 'PAGO' AND n.canal = 'WHATSAPP' AND n.recibo_id IS NOT NULL) AS reenviable
            FROM notificaciones_salientes n
            JOIN clientes c ON c.id = n.cliente_id
            LEFT JOIN users u ON u.id = n.usuario_id
            WHERE (? IS NULL OR n.id < CAST(? AS UNSIGNED))
            ORDER BY n.id DESC LIMIT 51
        `, [antes ?? null, antes ?? null]);
        const items = filas.slice(0, 50);
        return { items, siguiente: filas.length > 50 ? items[49].id : null };
    }

    private async origenReenvio(id: string) {
        if (!/^[1-9]\d{0,19}$/.test(id)) throw new BadRequestException('Notificación inválida.');
        const [origen] = await this.db.query<Array<Recibo & { numero_destino: string }>>(`
            SELECT r.id, r.codigo, r.total, n.cliente_id, CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente,
                   n.venta_id, n.numero_destino
            FROM notificaciones_salientes n
            JOIN recibos r ON r.id = n.recibo_id
            JOIN clientes c ON c.id = n.cliente_id
            LEFT JOIN ventas v ON v.id = r.venta_id
            LEFT JOIN anticipo_clientes a ON a.recibo_id = r.id
            WHERE n.id = ? AND n.tipo = 'PAGO' AND n.canal = 'WHATSAPP'
              AND (v.cliente_id = n.cliente_id OR a.cliente_id = n.cliente_id)
            LIMIT 1
        `, [id]);
        if (!origen) throw new NotFoundException('No se encontró un recibo para reenviar.');
        return origen;
    }

    async destinatariosReenvio(id: string) {
        const origen = await this.origenReenvio(id);
        return (await this.destinatarios(origen.cliente_id)).filter(item => item.disponible && item.numero !== origen.numero_destino);
    }

    async reenviarNotificacion(id: string, usuario: string, telefonoId: unknown, autorizacion: unknown, operacion: unknown) {
        if (typeof operacion !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operacion)) {
            throw new BadRequestException('Identificador de operación inválido.');
        }
        const origen = await this.origenReenvio(id);
        const destino = (await this.destinatarios(origen.cliente_id)).find(item =>
            item.id === telefonoId && item.disponible && item.numero !== origen.numero_destino);
        if (!destino) throw new BadRequestException('Selecciona otro teléfono válido de la agenda del cliente.');
        if (destino.requiere_autorizacion && autorizacion !== true) {
            throw new BadRequestException('Confirma que el cliente autorizó el envío a ese teléfono.');
        }
        return this.registrarEnvio(origen, destino, usuario, false, operacion.toLowerCase(), id);
    }
}
