import {
    BadRequestException,
    Injectable,
    Logger,
    ServiceUnavailableException,
    InternalServerErrorException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { BASE_QR_RECIBO } from '../../../common/helpers/recibo-qr.helper.js';

type ContactoChatwoot = { id: number; name?: string; phone_number: string; blocked?: boolean };
type ConversacionChatwoot = { id: number; inbox_id: number; status: string };
type PlantillaChatwoot = {
    id?: string;
    name: string;
    language: string;
    status: string;
    parameter_format?: string;
    components?: Array<{
        type: string;
        text?: string;
        buttons?: Array<{ type: string; url?: string }>;
    }>;
};

const PLANTILLA_RECIBO = 'notificacion_pago';
const URL_BOTON_RECIBO = BASE_QR_RECIBO + '{{1}}';

@Injectable()
export class ChatwootService {

    private readonly logger = new Logger(ChatwootService.name);

    constructor(
        private readonly configService: ConfigService,
    ) {}

    private async request<T>(
        path: string,
        method = 'GET',
        body?: Record<string, unknown>,
    ): Promise<T> {

        const baseUrl = this.configService
            .getOrThrow<string>('CHATWOOT_BASE_URL')
            .replace(/\/+$/, '');

        const token = this.configService
            .getOrThrow<string>('CHATWOOT_API_TOKEN');

        let response: Response;

        try {
            response = await fetch(`${baseUrl}${path}`, {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'api_access_token': token,
                },
                body: body ? JSON.stringify(body) : undefined,
                signal: AbortSignal.timeout(15000),
            });
        } catch {
            this.logger.error('No se pudo conectar con Chatwoot');

            throw new ServiceUnavailableException(
                'No se pudo establecer conexión con Chatwoot',
            );
        }

        if (!response.ok) {

            this.logger.error(
                `Chatwoot respondió con HTTP ${response.status}`,
            );

            throw new InternalServerErrorException(
                `Error de Chatwoot: HTTP ${response.status}`,
            );
        }

        return await response.json() as T;
    }

    private obtenerAccountId(): string {
        return this.configService
            .getOrThrow<string>('CHATWOOT_ACCOUNT_ID');
    }

    async comprobarConexion() {

        const accountId = this.obtenerAccountId();

        await this.request<unknown>(
            `/api/v1/accounts/${accountId}/inboxes`,
        );

        return {
            success: true,
            service: 'Chatwoot',
            status: 'CONNECTED',
            accountId,
            timestamp: new Date().toISOString(),
        };
    }

    async obtenerBandejas() {

        const accountId = this.obtenerAccountId();

        return this.request(
            `/api/v1/accounts/${accountId}/inboxes`,
        );
    }

    async enviarMensaje(
        conversationId: number,
        contenido: string,
    ) {

        const accountId = this.obtenerAccountId();

        return this.request<{ id?: number; status?: string }>(
            `/api/v1/accounts/${accountId}/conversations/${conversationId}/messages`,
            'POST',
            {
                content: contenido,
                message_type: 'outgoing',
                private: false,
                content_type: 'text',
            },
        );
    }

    async resolverConversacion(conversacion: number) {
        const ruta = `/api/v1/accounts/${this.obtenerAccountId()}/conversations/${conversacion}/toggle_status`;
        await this.request(ruta, 'POST', { status: 'resolved' });
    }

    async enviarCobro(numero: string, contenido: string) {
        const cuenta = this.obtenerAccountId();
        const bandeja = Number(this.configService.get('CHATWOOT_WHATSAPP_INBOX_ID'));
        const base = `/api/v1/accounts/${cuenta}`;
        const { payload: contactos } = await this.request<{ payload: ContactoChatwoot[] }>(
            `${base}/contacts/search?q=${encodeURIComponent(numero)}`,
        );
        const contacto = contactos.find(item => item.phone_number === numero && !item.blocked);
        if (!contacto) throw new BadRequestException('El número no tiene una conversación disponible en WhatsApp.');
        const { payload: conversaciones } = await this.request<{ payload: Array<ConversacionChatwoot & { can_reply?: boolean }> }>(
            `${base}/contacts/${contacto.id}/conversations`,
        );
        const conversacion = conversaciones.find(item => item.inbox_id === bandeja && item.can_reply === true);
        if (!conversacion) throw new BadRequestException('WhatsApp requiere una plantilla aprobada fuera de la ventana de atención.');
        const mensaje = await this.enviarMensaje(conversacion.id, contenido);
        if (!mensaje.id || mensaje.status === 'failed') {
            throw new ServiceUnavailableException('Chatwoot no confirmó el envío del mensaje.');
        }
        return { cuenta, conversacion: conversacion.id, mensaje: mensaje.id };
    }

    async derivarConsultaPrecio(conversacion: number) {
        const base = `/api/v1/accounts/${this.obtenerAccountId()}`;
        const agentes = await this.request<Array<{ id: number; email?: string }>>(`${base}/agents`);
        const agente = agentes.find(item => item.email?.toLowerCase() === 'caja.morazan@tilk.cloud');
        if (!agente || !Number.isSafeInteger(agente.id) || agente.id < 1) {
            throw new ServiceUnavailableException('El agente de consultas de precio no está disponible en Chatwoot.');
        }
        const ruta = `${base}/conversations/${conversacion}`;
        await this.request(ruta + '/toggle_status', 'POST', { status: 'open' });
        await this.request(ruta + '/assignments', 'POST', { assignee_id: agente.id });
    }

    async derivarConsultaSaldo(conversacion: number) {
        const ruta = `/api/v1/accounts/${this.obtenerAccountId()}/conversations/${conversacion}`;
        const equipo = Number(this.configService.get<string>('CHATWOOT_SALDOS_TEAM_ID'));
        if (Number.isSafeInteger(equipo) && equipo > 0) {
            await this.request(ruta + '/assignments', 'POST', { team_id: equipo });
        }
        await this.request(ruta + '/toggle_status', 'POST', { status: 'open' });
        await this.request(ruta + '/messages', 'POST', {
            content: 'El cliente solicitó ayuda para consultar su saldo después de tres intentos. Verifica su identidad antes de compartir datos.',
            private: true,
            message_type: 'outgoing',
            content_type: 'text',
        });
    }

    async enviarRecibo(recibo: {
        numero: string;
        nombreContacto: string;
        codigo: string;
        monto: string;
        sufijo: string;
        asignarNotificaciones?: boolean;
    }) {
        const inboxId = Number(this.configService.get('CHATWOOT_WHATSAPP_INBOX_ID'));
        if (!Number.isSafeInteger(inboxId) || inboxId <= 0) {
            throw new ServiceUnavailableException('Configura la bandeja de WhatsApp de Chatwoot.');
        }

        const base = `/api/v1/accounts/${this.obtenerAccountId()}`;
        const idioma = this.configService.get<string>('CHATWOOT_RECIBO_TEMPLATE_LANGUAGE') || 'es_HN';
        const { payload: plantillas } = await this.request<{ payload: PlantillaChatwoot[] }>(
            `${base}/inboxes/${inboxId}/message_templates?name=${PLANTILLA_RECIBO}`,
        );
        const plantilla = plantillas.find(item => item.name === PLANTILLA_RECIBO
            && item.language.toLowerCase() === idioma.toLowerCase() && item.status.toUpperCase() === 'APPROVED');
        if (!plantilla) {
            throw new ServiceUnavailableException('La bandeja de Chatwoot no tiene aprobada la plantilla notificacion_pago en el idioma configurado.');
        }

        const componentes = plantilla.components ?? [];
        const cuerpo = componentes.find(componente => componente.type === 'BODY')?.text ?? '';
        const botones = componentes.find(componente => componente.type === 'BUTTONS')?.buttons ?? [];
        const indiceBoton = botones.findIndex(boton => boton.type.toUpperCase() === 'URL' && boton.url === URL_BOTON_RECIBO);
        if (indiceBoton < 0) {
            throw new ServiceUnavailableException(
                `La plantilla notificacion_pago (${plantilla.id ?? idioma}) sincronizada en Chatwoot no tiene el botón del recibo con la URL esperada. Revisa la cuenta de WhatsApp asociada a la bandeja.`,
            );
        }
        if (plantilla.parameter_format === 'NAMED' || !cuerpo.includes('{{1}}') || !cuerpo.includes('{{2}}')) {
            throw new ServiceUnavailableException('La plantilla de Chatwoot debe tener las variables de monto y referencia en el cuerpo.');
        }
        const parametrosBoton = Array.from({ length: indiceBoton + 1 }, (_, indice) => indice === indiceBoton ? {
            type: 'url',
            parameter: recibo.sufijo,
            url: URL_BOTON_RECIBO,
            variables: ['1'],
        } : null);

        const { payload } = await this.request<{ payload: ContactoChatwoot[] }>(
            `${base}/contacts/search?q=${encodeURIComponent(recibo.numero)}`,
        );
        const existente = payload.find(contacto => contacto.phone_number === recibo.numero);
        if (existente?.blocked) {
            throw new ServiceUnavailableException('Este contacto está bloqueado en Chatwoot.');
        }

        if (existente && recibo.nombreContacto && existente.name !== recibo.nombreContacto) {
            await this.request(`${base}/contacts/${existente.id}`, 'PUT', { name: recibo.nombreContacto });
        }

        const contacto = existente ?? (await this.request<{ payload: { contact: ContactoChatwoot } }>(
            `${base}/contacts`, 'POST', {
                inbox_id: inboxId,
                name: recibo.nombreContacto || recibo.numero,
                phone_number: recibo.numero,
            },
        )).payload.contact;

        const conversaciones = await this.request<{ payload: ConversacionChatwoot[] }>(
            `${base}/contacts/${contacto.id}/conversations`,
        );
        const conversacion = conversaciones.payload.find(item => item.inbox_id === inboxId && item.status === 'open')
            ?? conversaciones.payload.find(item => item.inbox_id === inboxId)
            ?? await this.request<ConversacionChatwoot>(`${base}/conversations`, 'POST', {
                inbox_id: inboxId,
                contact_id: contacto.id,
            });

        const contenido = cuerpo.replace(/\{\{([12])\}\}/g, (_variable, posicion) => posicion === '1' ? recibo.monto : recibo.codigo);
        const mensaje = await this.request<{ id?: number; status?: string }>(
            `${base}/conversations/${conversacion.id}/messages`, 'POST', {
                message_type: 'outgoing',
                private: false,
                content_type: 'text',
                content: contenido,
                template_params: {
                    name: plantilla.name,
                    category: 'UTILITY',
                    language: plantilla.language,
                    processed_params: {
                        body: { '1': recibo.monto, '2': recibo.codigo },
                        buttons: parametrosBoton,
                    },
                },
            },
        );
        if (!mensaje.id || mensaje.status === 'failed') {
            throw new ServiceUnavailableException('Chatwoot no confirmó la recepción del mensaje.');
        }
        let agenteId: number | null = null;
        let errorAsignacion: string | null = null;
        if (recibo.asignarNotificaciones) {
            try {
                const agentes = await this.request<Array<{ id: number; email: string }>>(`${base}/agents`);
                const agente = agentes.find(item => item.email?.toLowerCase() === 'notificaciones@surtilainez.com');
                if (!agente) throw new Error('Agente de notificaciones ausente.');
                await this.request(`${base}/conversations/${conversacion.id}/assignments`, 'POST', { assignee_id: agente.id });
                agenteId = agente.id;
            } catch {
                errorAsignacion = 'Chatwoot aceptó el mensaje, pero no confirmó la asignación al agente de notificaciones.';
                this.logger.warn(`Asignación de notificación sin confirmar. Conversación=${conversacion.id}`);
            }
        }
        return {
            mensaje_id: mensaje.id, conversacion_id: conversacion.id, cuenta_id: this.obtenerAccountId(),
            idioma: plantilla.language, contenido, agente_id: agenteId, error_asignacion: errorAsignacion,
        };
    }
}
