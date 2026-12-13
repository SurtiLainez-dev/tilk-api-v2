export const MENU_PRINCIPAL = [
    '👋 ¡Bienvenido a *Surtidora Lainez*!',
    'Estás en nuestro *Centro de Ayuda al Cliente*. Será un placer atenderte.',
    '',
    '¿Qué te gustaría hacer hoy?',
    '1️⃣ Crear una ficha de garantía.',
    '2️⃣ Enviar un depósito a cuenta.',
    '3️⃣ Consultar el precio de un artículo.',
    '4️⃣ Consultar saldos de mis cuentas.',
    '5️⃣ Hablar con un agente de cobros.',
    '6️⃣ Consultar el estado de un traspaso.',
    '',
    'Por favor, responde con el número de la opción que necesitas.',
    '¡Gracias por confiar en nosotros!',
].join('\n');

export const MENU_GARANTIAS = [
    '🛠️ *Centro de Ayuda — Garantías*',
    '',
    'Estamos para ayudarte con la garantía de tus productos.',
    '',
    '¿Qué deseas realizar?',
    '1️⃣ Crear una ficha de garantía.',
    '2️⃣ Consultar una ficha de garantía existente.',
    '3️⃣ Volver al menú principal.',
    '4️⃣ Finalizar la conversación.',
    '',
    'Por favor, responde con el número de la opción que necesitas.',
].join('\n');

const OPCIONES = '¿Deseas realizar otra consulta?\n\n1️⃣ Volver al menú principal.\n2️⃣ Finalizar la conversación.';

const CREAR_GARANTIA = [
    '📝 *Creación de ficha de garantía*',
    '',
    'Para brindarte una atención más rápida y eficiente, actualmente puedes crear tu ficha de garantía directamente desde nuestra página web, sin necesidad de visitar nuestras sucursales.',
    '',
    '🌐 Ingresa al siguiente enlace:',
    'https://surtilainez.com/utilidades/garantias/nueva',
    '',
    'Completa la información solicitada y sigue las instrucciones que aparecen en pantalla.',
    '',
    OPCIONES,
    '',
    '¡Estamos para servirte!',
].join('\n');

const CONSULTAR_GARANTIA = [
    '🔎 *Consulta de ficha de garantía*',
    '',
    'La consulta automática de fichas aún no está disponible.',
    '',
    OPCIONES,
].join('\n');

export const DESPEDIDA = [
    '👋 *¡Gracias por comunicarte con Surtidora Lainez!*',
    '',
    'Ha sido un placer atenderte. Esperamos que la información proporcionada haya sido de utilidad.',
    '',
    'Recuerda que puedes comunicarte nuevamente con nosotros cuando lo necesites.',
    '',
    '💙 Gracias por tu confianza y preferencia.',
    '',
    '*Surtidora Lainez*',
    'Siempre a tu servicio.',
].join('\n');

export type PasoGarantias = 'MENU_GARANTIAS' | 'CREAR_GARANTIA' | 'CONSULTA_FICHA' | 'FINALIZADO';

export function navegarGarantias(paso: Exclude<PasoGarantias, 'FINALIZADO'>, opcion: string): {
    paso: PasoGarantias | 'INICIO';
    respuesta: string;
} {
    const submenu = paso === 'MENU_GARANTIAS';
    if (opcion === 'menu' || opcion === 'menú' || opcion === (submenu ? '3' : '1')) {
        return { paso: 'INICIO', respuesta: MENU_PRINCIPAL };
    }
    if (opcion === 'salir' || opcion === (submenu ? '4' : '2')) {
        return { paso: 'FINALIZADO', respuesta: DESPEDIDA };
    }
    if (submenu && opcion === '1') return { paso: 'CREAR_GARANTIA', respuesta: CREAR_GARANTIA };
    if (submenu && opcion === '2') return { paso: 'CONSULTA_FICHA', respuesta: CONSULTAR_GARANTIA };
    return { paso, respuesta: 'Elige una de las opciones del menú.\n\n' + (submenu ? MENU_GARANTIAS : OPCIONES) };
}
