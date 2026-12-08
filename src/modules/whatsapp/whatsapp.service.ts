import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { ChatwootService } from './services/chatwoot.service.js';
import { WhatsappSaldosService } from './services/whatsapp-saldos.service.js';
import { DESPEDIDA, MENU_GARANTIAS, MENU_PRINCIPAL, navegarGarantias, type PasoGarantias } from './whatsapp-garantias.js';

type Paso = 'INICIO' | 'IDENTIDAD' | 'CUENTA' | 'REINTENTO' | 'AGENTE' | 'OPCIONES_SALDO'
    | 'PROMESA_DIAS' | 'LIMITE_PROMESA' | 'DERIVADO' | PasoGarantias;
type Sesion = {
    conversacion_id: string;
    ultimo_mensaje_id: string;
    cliente_id: string | null;
    venta_id: string | null;
    intentos: number;
    paso: Paso;
    minutos: number;
};

const PEDIR_IDENTIDAD = 'Para consultar el saldo, escribe los 13 dígitos de tu identidad hondureña, sin guiones ni espacios.\n\n0. Cancelar';
const SIN_COINCIDENCIA = 'No encontramos una cuenta que coincida con los datos y el número de WhatsApp de esta conversación.';
const MENU_REINTENTO = '1. Volver a intentar\n0. Cancelar';
const MENU_AGENTE = 'Llegaste al límite de tres intentos.\n*2* Hablar con un agente\n*3* Salir';
const OPCIONES_SALDO = '¿Qué deseas hacer ahora?\n*1* Volver al menú principal\n*2* Hablar con un asesor de Cobros\n*3* Salir';
const PEDIR_DIAS = '¿En cuántos días deseas programar tu promesa de pago? Escribe un número del 1 al 5.\n\n*0* Cancelar';
const LIMITE_PROMESA = 'Ya programaste dos promesas de pago por WhatsApp este mes.\n\n*2* Hablar con un asesor de Cobros\n*3* Salir';

function objeto(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

@Injectable()
export class WhatsappService {
    constructor(
        private readonly db: DataSource,
        private readonly config: ConfigService,
        private readonly chatwoot: ChatwootService,
        private readonly saldos: WhatsappSaldosService,
    ) {}

    async procesarWebhook(payload: Record<string, unknown>) {
        const recibido = { success: true, received: true, event: payload.event ?? null };
        if (payload.event !== 'message_created' || payload.private !== false
            || (payload.message_type !== 'incoming' && payload.message_type !== 0)
            || typeof payload.content !== 'string') return recibido;

        const cuenta = String(objeto(payload.account).id ?? '');
        const conversacion = objeto(payload.conversation);
        const bandeja = String(objeto(payload.inbox).id ?? conversacion.inbox_id ?? '');
        const mensajeId = Number(payload.id);
        const conversacionId = Number(conversacion.id);
        const contacto = objeto(conversacion.contact_inbox);
        const emisor = objeto(payload.sender);
        const remitente = String(contacto.source_id ?? '').replace(/^\+/, '');
        if (cuenta !== this.config.get<string>('CHATWOOT_ACCOUNT_ID')
            || bandeja !== this.config.get<string>('CHATWOOT_WHATSAPP_INBOX_ID')
            || conversacion.channel !== 'Channel::Whatsapp'
            || !emisor.id || String(emisor.id) !== String(contacto.contact_id)
            || emisor.blocked === true
            || !Number.isSafeInteger(mensajeId) || mensajeId < 1
            || !Number.isSafeInteger(conversacionId) || conversacionId < 1
            || !/^[1-9]\d{6,14}$/.test(remitente)) return recibido;

        const texto = payload.content.trim();
        if (!texto || texto.length > 100) return recibido;
        const clave = createHash('sha256').update(`${cuenta}:${bandeja}:${remitente}`).digest('hex');
        const resolver = await this.db.transaction(async manager => {
            if (texto === '4' || texto === '1') {
                await manager.query('INSERT IGNORE INTO consultas_saldo_whatsapp (remitente_hash) VALUES (?)', [clave]);
            }
            const [sesion] = await manager.query<Sesion[]>(`
                SELECT conversacion_id, ultimo_mensaje_id, cliente_id, venta_id, intentos, paso,
                       TIMESTAMPDIFF(MINUTE, actualizado_en, CURRENT_TIMESTAMP) AS minutos
                FROM consultas_saldo_whatsapp WHERE remitente_hash = ? FOR UPDATE
            `, [clave]);
            if (!sesion || mensajeId < Number(sesion.ultimo_mensaje_id)) return false;
            if (mensajeId === Number(sesion.ultimo_mensaje_id)) {
                return sesion.paso === 'FINALIZADO'
                    && Number(sesion.conversacion_id) === conversacionId
                    && conversacion.status !== 'resolved';
            }

            if (sesion.paso !== 'FINALIZADO' && Number(sesion.minutos) >= 30) {
                Object.assign(sesion, { paso: 'INICIO', intentos: 0, cliente_id: null, venta_id: null });
            } else if (sesion.paso !== 'FINALIZADO' && Number(sesion.conversacion_id) !== conversacionId) {
                sesion.cliente_id = null;
                sesion.venta_id = null;
                if (sesion.paso !== 'AGENTE' && sesion.paso !== 'DERIVADO') sesion.paso = 'INICIO';
            }

            const respuesta = await this.responder(manager, sesion, texto, remitente, conversacionId);
            if (!respuesta) return false;
            const enviado = await this.chatwoot.enviarMensaje(conversacionId, respuesta);
            if (!enviado.id || enviado.status === 'failed') throw new Error('Chatwoot rechazó la respuesta del menú.');
            await manager.query(`
                UPDATE consultas_saldo_whatsapp
                SET paso = ?, cliente_id = ?, venta_id = ?, intentos = ?, ultimo_mensaje_id = ?, conversacion_id = ?
                WHERE remitente_hash = ?
            `, [sesion.paso, sesion.cliente_id, sesion.venta_id, sesion.intentos, mensajeId, conversacionId, clave]);
            return sesion.paso === 'FINALIZADO';
        });
        if (resolver) await this.chatwoot.resolverConversacion(conversacionId);
        return recibido;
    }

    private opcionesSaldo(sesion: Sesion) {
        return OPCIONES_SALDO + (sesion.venta_id ? '\n*4* Programar una promesa de pago' : '');
    }

    private async responder(manager: EntityManager, sesion: Sesion, texto: string, remitente: string, conversacion: number) {
        switch (sesion.paso) {
            case 'MENU_GARANTIAS':
            case 'CREAR_GARANTIA':
            case 'CONSULTA_FICHA': {
                const transicion = navegarGarantias(sesion.paso, texto.toLowerCase());
                sesion.paso = transicion.paso;
                return transicion.respuesta;
            }
            case 'FINALIZADO':
                sesion.paso = 'INICIO';
                return MENU_PRINCIPAL;
            case 'DERIVADO':
                return null;
            case 'OPCIONES_SALDO':
            case 'LIMITE_PROMESA':
            case 'AGENTE':
                if (texto === '2') {
                    await this.chatwoot.derivarConsultaSaldo(conversacion);
                    Object.assign(sesion, { paso: 'DERIVADO', cliente_id: null, venta_id: null });
                    return 'Dejamos tu solicitud en esta conversación para que un agente pueda ayudarte.';
                }
                if (texto === '0' || texto === '3' || texto.toLowerCase() === 'salir') {
                    Object.assign(sesion, { paso: 'FINALIZADO', cliente_id: null, venta_id: null, intentos: 0 });
                    return DESPEDIDA;
                }
                if (sesion.paso === 'OPCIONES_SALDO' && texto === '1') {
                    Object.assign(sesion, { paso: 'INICIO', cliente_id: null, venta_id: null });
                    return MENU_PRINCIPAL;
                }
                if (sesion.paso === 'OPCIONES_SALDO' && texto === '4' && sesion.cliente_id && sesion.venta_id) {
                    sesion.paso = 'PROMESA_DIAS';
                    return PEDIR_DIAS;
                }
                if (sesion.paso === 'AGENTE') return MENU_AGENTE;
                return sesion.paso === 'LIMITE_PROMESA' ? LIMITE_PROMESA : this.opcionesSaldo(sesion);
            case 'PROMESA_DIAS': {
                if (texto === '0') {
                    sesion.paso = 'OPCIONES_SALDO';
                    return this.opcionesSaldo(sesion);
                }
                if (!/^[1-5]$/.test(texto)) return PEDIR_DIAS;
                const resultado = sesion.cliente_id && sesion.venta_id
                    ? await this.saldos.programarPromesa(manager, sesion.cliente_id, sesion.venta_id, Number(texto))
                    : { estado: 'SIN_CUENTA' } as const;
                Object.assign(sesion, { paso: 'OPCIONES_SALDO', cliente_id: null, venta_id: null });
                if (resultado.estado === 'LIMITE') {
                    sesion.paso = 'LIMITE_PROMESA';
                    return LIMITE_PROMESA;
                }
                if (resultado.estado === 'SIN_CUENTA') {
                    return 'Esta cuenta ya no está disponible para programar una promesa.\n\n' + OPCIONES_SALDO;
                }
                return `Registramos tu promesa de pago para el *${resultado.fecha}*.\n\n` + OPCIONES_SALDO;
            }
            case 'INICIO':
                if (texto === '1') {
                    sesion.paso = 'MENU_GARANTIAS';
                    return MENU_GARANTIAS;
                }
                if (texto !== '4') return null;
                sesion.paso = 'IDENTIDAD';
                return PEDIR_IDENTIDAD;
        }

        if (texto === '0') {
            sesion.paso = 'INICIO';
            sesion.cliente_id = null;
            sesion.venta_id = null;
            return 'Consulta cancelada. Responde 4 para iniciar otra consulta de saldos.';
        }
        if (sesion.paso === 'REINTENTO') {
            if (texto !== '1' && texto !== '4') return MENU_REINTENTO;
            sesion.paso = 'IDENTIDAD';
            return PEDIR_IDENTIDAD;
        }
        if (sesion.paso === 'IDENTIDAD') {
            if (!/^\d{13}$/.test(texto)) return PEDIR_IDENTIDAD;
            sesion.cliente_id = await this.saldos.clienteVerificado(manager, texto, remitente);
            if (sesion.cliente_id) {
                const cuentas = await this.saldos.listarPendientes(manager, sesion.cliente_id, 1);
                if (cuentas) {
                    sesion.paso = 'CUENTA';
                    return cuentas;
                }
                sesion.cliente_id = null;
                sesion.intentos = 0;
                sesion.paso = 'OPCIONES_SALDO';
                return 'No tienes cuentas pendientes con saldo.\n\n' + OPCIONES_SALDO;
            }
        }

        if (sesion.paso === 'CUENTA' && sesion.cliente_id) {
            const pagina = /^lista ([1-9]\d{0,5})$/i.exec(texto);
            if (pagina) {
                const cuentas = await this.saldos.listarPendientes(manager, sesion.cliente_id, Number(pagina[1]));
                return cuentas ?? 'No hay cuentas en esa página. Escribe *lista 1* o el número de tu cuenta.';
            }
            const saldo = await this.saldos.consultar(manager, sesion.cliente_id, texto);
            if (saldo) {
                sesion.venta_id = saldo.ventaId;
                sesion.paso = 'OPCIONES_SALDO';
                sesion.intentos = 0;
                return saldo.mensaje + '\n\n' + this.opcionesSaldo(sesion);
            }
        }
        sesion.cliente_id = null;
        sesion.venta_id = null;
        sesion.intentos++;
        sesion.paso = sesion.intentos >= 3 ? 'AGENTE' : 'REINTENTO';
        return SIN_COINCIDENCIA + '\n\n' + (sesion.paso === 'AGENTE' ? MENU_AGENTE : MENU_REINTENTO);
    }
}
