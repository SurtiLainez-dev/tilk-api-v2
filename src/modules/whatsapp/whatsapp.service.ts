import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { ChatwootService } from './services/chatwoot.service.js';
import { WhatsappSaldosService } from './services/whatsapp-saldos.service.js';
import { DESPEDIDA, MENU_PRINCIPAL, navegarGarantias, type PasoGarantias } from './whatsapp-garantias.js';
import { DepositosWhatsappService } from '../web-publica/depositos-whatsapp.service.js';
import { TraspasoConsultaService } from '../web-publica/traspaso-consulta.service.js';

const CONFIRMACION_AGENTE = 'Un agente de Colección se pondrá en contacto contigo por este chat en un máximo de 15 minutos.';

type Paso = 'INICIO' | 'IDENTIDAD' | 'CUENTA' | 'REINTENTO' | 'AGENTE' | 'OPCIONES_SALDO'
    | 'PROMESA_DIAS' | 'LIMITE_PROMESA' | 'DERIVADO' | 'DEPOSITO_AVISO' | 'DEPOSITO_ID' | 'PRECIO_CIUDAD'
    | 'TRASPASO_ID' | 'TRASPASO_MOTO' | 'TRASPASO_FIN' | 'FIN_TRAMITE' | PasoGarantias;
type Sesion = {
    conversacion_id: string;
    ultimo_mensaje_id: string;
    cliente_id: string | null;
    venta_id: string | null;
    intentos: number;
    paso: Paso;
    minutos: number;
};

const PEDIR_DOCUMENTO = 'Escribe tu identidad hondureña de 13 dígitos o tu RTN de 14 dígitos.';
const PEDIR_IDENTIDAD = 'Para consultar el saldo, envía tu documento. ' + PEDIR_DOCUMENTO + '\n\n0. Cancelar';
const SIN_COINCIDENCIA = 'No pudimos verificar los datos con el número de WhatsApp de este chat. Intenta desde tu número registrado o pide ayuda a un agente.';
const MENU_REINTENTO = '1. Volver a intentar\n2. Hablar con un agente\n0. Cancelar';
const MENU_AGENTE = 'Llegaste al límite de tres intentos.\n*2* Hablar con un agente\n*3* Salir';
const OPCIONES_SALDO = '¿Qué deseas hacer ahora?\n*1* Volver al menú principal\n*2* Hablar con un asesor de Cobros\n*3* Salir';
const PEDIR_DIAS = '¿En cuántos días deseas programar tu promesa de pago? Escribe un número del 1 al 5.\n\n*0* Cancelar';
const LIMITE_PROMESA = 'Ya programaste dos promesas de pago por WhatsApp este mes.\n\n*2* Hablar con un asesor de Cobros\n*3* Salir';
const CERRAR_TRAMITE = '\n\n*1* Volver al menú principal\n*0* Salir';
const AVISO_DEPOSITO = 'Si pagaste por banca en línea o mediante un Agente Atlántida directamente a tu cuenta de SURTIDORA LAINEZ, el pago se aplica automáticamente. Puedes revisar tus saldos desde el menú principal.\n\nSi necesitas enviar un comprobante para revisión, responde *2* para continuar.' + CERRAR_TRAMITE;
const IDENTIDAD_DEPOSITO = PEDIR_DOCUMENTO + CERRAR_TRAMITE;
const IDENTIDAD_TRASPASO = 'Para consultar tu traspaso, envía tu documento. ' + PEDIR_DOCUMENTO + CERRAR_TRAMITE;
const OPCIONES_TRASPASO = '\n\n*1* Volver a comenzar\n*2* Menú principal\n*0* Salir';
const SOLO_TEXTO = 'En este paso solo podemos recibir mensajes de texto. Escribe tu respuesta para continuar.';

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
        private readonly depositos: DepositosWhatsappService,
        private readonly traspasos: TraspasoConsultaService,
    ) {}

    async procesarWebhook(payload: Record<string, unknown>) {
        const recibido = { success: true, received: true, event: payload.event ?? null };
        if (payload.event !== 'message_created' || payload.private !== false
            || (payload.message_type !== 'incoming' && payload.message_type !== 0)) return recibido;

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

        const contenido = typeof payload.content === 'string' ? payload.content.trim() : '';
        const esAdjunto = Array.isArray(payload.attachments) && payload.attachments.length > 0;
        const soloTexto = !contenido || esAdjunto;
        const texto = !soloTexto && contenido.length <= 100 ? contenido : '';
        const clave = createHash('sha256').update(`${cuenta}:${bandeja}:${remitente}`).digest('hex');
        const resolver = await this.db.transaction(async manager => {
            await manager.query('INSERT IGNORE INTO consultas_saldo_whatsapp (remitente_hash) VALUES (?)', [clave]);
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

            if (sesion.paso === 'DERIVADO' && Number(sesion.conversacion_id) === conversacionId) {
                return false;
            }
            if (sesion.paso !== 'FINALIZADO' && (Number(sesion.minutos) >= 30 || Number(sesion.conversacion_id) !== conversacionId)) {
                Object.assign(sesion, { paso: 'INICIO', intentos: 0, cliente_id: null, venta_id: null });
            }

            const respuesta = await this.responder(manager, sesion, texto, remitente, conversacionId);
            if (respuesta) {
                const enviado = await this.chatwoot.enviarMensaje(conversacionId, soloTexto ? SOLO_TEXTO + '\n\n' + respuesta : respuesta);
                if (!enviado.id || enviado.status === 'failed') throw new Error('Chatwoot rechazó la respuesta del menú.');
            }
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

    private async listarMotos(manager: EntityManager, cliente: string, pagina: number) {
        const motos = await this.traspasos.listar(manager, cliente);
        const inicio = (pagina - 1) * 15;
        const items = motos.slice(inicio, inicio + 15);
        if (!items.length) return null;
        return [
            '*Tus motocicletas*',
            ...items.map(moto => `*${moto.id}* · ${moto.modelo?.slice(0, 60) ?? 'Modelo sin registrar'} · ${moto.color?.slice(0, 35) ?? 'Sin color'} · chasis ${moto.chasis?.slice(0, 32) ?? 'sin registrar'}`),
            '',
            'Escribe el número que aparece junto a tu moto.',
            ...(motos.length > inicio + 15 ? [`Escribe *lista ${pagina + 1}* para ver más motocicletas.`] : []),
            'Escribe *menú* para volver o *0* para salir.',
        ].join('\n');
    }

    private opcionesSaldo(sesion: Sesion) {
        return OPCIONES_SALDO + (sesion.venta_id ? '\n*4* Programar una promesa de pago' : '');
    }

    private async responder(manager: EntityManager, sesion: Sesion, texto: string, remitente: string, conversacion: number) {
        switch (sesion.paso) {
            case 'TRASPASO_ID':
            case 'TRASPASO_MOTO':
            case 'TRASPASO_FIN':
                if (texto === '0') {
                    Object.assign(sesion, { paso: 'FINALIZADO', cliente_id: null, venta_id: null, intentos: 0 });
                    return DESPEDIDA;
                }
                if ((sesion.paso === 'TRASPASO_FIN' && texto === '2') || (sesion.paso === 'TRASPASO_ID' && texto === '1') || texto.toLowerCase() === 'menu') {
                    Object.assign(sesion, { paso: 'INICIO', cliente_id: null, venta_id: null, intentos: 0 });
                    return MENU_PRINCIPAL;
                }
                if (sesion.paso === 'TRASPASO_FIN') {
                    if (texto !== '1') return 'Elige cómo continuar.' + OPCIONES_TRASPASO;
                    sesion.paso = 'TRASPASO_ID';
                    return IDENTIDAD_TRASPASO;
                }
                if (sesion.paso === 'TRASPASO_ID') {
                    if (!/^\d{13,14}$/.test(texto.replace(/[ -]/g, ''))) return IDENTIDAD_TRASPASO;
                    const cliente = await this.saldos.clienteVerificado(manager, texto, remitente);
                    if (!cliente) {
                        if (++sesion.intentos >= 3) {
                            sesion.paso = 'AGENTE';
                            return SIN_COINCIDENCIA + '\n\n' + MENU_AGENTE;
                        }
                        return SIN_COINCIDENCIA + '\n\n' + IDENTIDAD_TRASPASO;
                    }
                    const lista = await this.listarMotos(manager, cliente, 1);
                    if (!lista) {
                        sesion.paso = 'TRASPASO_FIN';
                        return 'No encontramos motocicletas asociadas a tu documento.' + OPCIONES_TRASPASO;
                    }
                    Object.assign(sesion, { paso: 'TRASPASO_MOTO', cliente_id: cliente, intentos: 0 });
                    return lista;
                }
                if (sesion.cliente_id && /^lista [1-9]\d?$/i.test(texto)) {
                    return await this.listarMotos(manager, sesion.cliente_id, Number(texto.slice(6)))
                        ?? 'No hay motocicletas en esa página. Escribe *lista 1* para volver.';
                }
                if (!sesion.cliente_id || !/^[1-9]\d{0,19}$/.test(texto)) {
                    return 'Escribe el número de una motocicleta de la lista, *menú* para volver o *0* para salir.';
                }
                {
                    const enlace = await this.traspasos.enlaceWhatsapp(manager, sesion.cliente_id, texto);
                    Object.assign(sesion, { paso: 'TRASPASO_FIN', cliente_id: null });
                    return (enlace ? 'Consulta el estado de tu traspaso aquí:\n' + enlace
                        : 'No hay un traspaso iniciado para esa motocicleta a tu nombre.') + OPCIONES_TRASPASO;
                }
            case 'FIN_TRAMITE':
            case 'DEPOSITO_AVISO':
            case 'DEPOSITO_ID':
                if (texto === '0') {
                    sesion.paso = 'FINALIZADO';
                    return DESPEDIDA;
                }
                if (texto === '1') {
                    sesion.paso = 'INICIO';
                    return MENU_PRINCIPAL;
                }
                if (sesion.paso === 'FIN_TRAMITE') return 'Elige una opción.' + CERRAR_TRAMITE;
                if (sesion.paso === 'DEPOSITO_AVISO') {
                    if (texto !== '2') return AVISO_DEPOSITO;
                    sesion.paso = 'DEPOSITO_ID';
                    sesion.intentos = 0;
                    return IDENTIDAD_DEPOSITO;
                }
                if (!/^\d{13,14}$/.test(texto.replace(/[ -]/g, ''))) return IDENTIDAD_DEPOSITO;
                {
                    const cliente = await this.saldos.clienteParaComprobante(manager, texto);
                    if (!cliente) {
                        sesion.intentos++;
                        if (sesion.intentos >= 3) {
                            sesion.paso = 'AGENTE';
                            return 'No pudimos generar el enlace de comprobante.' + '\n\n' + MENU_AGENTE;
                        }
                        return 'Revisa el documento e inténtalo de nuevo.' + '\n\n' + IDENTIDAD_DEPOSITO;
                    }
                    const enlace = await this.depositos.crearEnlace(manager, cliente);
                    sesion.paso = 'FIN_TRAMITE';
                    sesion.intentos = 0;
                    return `Usa este enlace en los próximos *20 minutos* para enviar tu comprobante. Cobros revisará el depósito antes de aplicarlo.\n\n${enlace}` + CERRAR_TRAMITE;
                }
            case 'PRECIO_CIUDAD': {
                if (texto === '0') {
                    sesion.paso = 'INICIO';
                    return MENU_PRINCIPAL;
                }
                if (!texto) {
                    sesion.paso = 'INICIO';
                    return MENU_PRINCIPAL;
                }
                await this.chatwoot.asignarAgenteColeccion(conversacion);
                sesion.paso = 'DERIVADO';
                return CONFIRMACION_AGENTE;
            }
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
                    await this.chatwoot.asignarAgenteColeccion(conversacion);
                    Object.assign(sesion, { paso: 'DERIVADO', cliente_id: null, venta_id: null });
                    return CONFIRMACION_AGENTE;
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
                if (texto === '6') {
                    Object.assign(sesion, { paso: 'TRASPASO_ID', cliente_id: null, venta_id: null, intentos: 0 });
                    return IDENTIDAD_TRASPASO;
                }
                if (texto === '1') {
                    sesion.paso = 'FIN_TRAMITE';
                    return 'Para agilizar tu atención, puedes crear tu ficha de garantía desde este enlace:\n\nhttps://surtilainez.com/utilidades/garantias/nueva' + CERRAR_TRAMITE;
                }
                if (texto === '2') {
                    sesion.paso = 'DEPOSITO_AVISO';
                    return AVISO_DEPOSITO;
                }
                if (texto === '3') {
                    await this.chatwoot.asignarAgenteBonitoOriental(conversacion);
                    sesion.paso = 'DERIVADO';
                    return 'El equipo de Surti Lainez Bonito Oriental te atenderá por este chat.';
                }
                if (texto === '5') {
                    await this.chatwoot.asignarAgenteColeccion(conversacion);
                    sesion.paso = 'DERIVADO';
                    return CONFIRMACION_AGENTE;
                }
                if (texto !== '4') return MENU_PRINCIPAL;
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
            if (texto === '2') {
                await this.chatwoot.asignarAgenteColeccion(conversacion);
                Object.assign(sesion, { paso: 'DERIVADO', cliente_id: null, venta_id: null });
                return CONFIRMACION_AGENTE;
            }
            if (texto !== '1' && texto !== '4') return MENU_REINTENTO;
            sesion.paso = 'IDENTIDAD';
            return PEDIR_IDENTIDAD;
        }
        if (sesion.paso === 'IDENTIDAD') {
            if (!/^\d{13,14}$/.test(texto.replace(/[ -]/g, ''))) return PEDIR_IDENTIDAD;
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
            if (!texto || !/^(?:lista [1-9]\d{0,5}|[a-z0-9][a-z0-9-]{0,39})$/i.test(texto)) {
                return await this.saldos.listarPendientes(manager, sesion.cliente_id, 1)
                    ?? 'Escribe el número de tu cuenta o responde *0* para cancelar.';
            }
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
