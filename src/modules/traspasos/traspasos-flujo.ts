export const recibido = 'TRASPASO RECIBIDO';
export const enviado = 'ENVIADO AL BUFETE LAINEZ';
export const enviadoNotario = 'ENVIADO AL NOTARIO';
export const espera = 'BUFETE LAINEZ - EN ESPERA DE INSCRIPCION';
export const alIp = 'ENVIADO A INSCRIPCION';
export const completado = 'DOCUMENTOS COMPLETADOS - BUFETE LAINEZ';
export const distribucion = 'EN DISTRIBUCION AL PISO DE VENTA';
export const paraEntrega = 'LISTO PARA ENTREGA';
export const entregado = 'ENTREGADO';
export const retornoBufete = 'RETORNADO DEL BUFETE LAINEZ';
export const retornoNotario = 'RETORNADO DEL NOTARIO';
export const retornoInscripcion = 'RETORNADO DE INSCRIPCION';
export const rechazos = ['NO PROCEDE - VENTA NO CANCELADA', 'NO PROCEDE - FALTA DOCUMENTACION'];
export const requierenMotivo = [...rechazos, retornoBufete, retornoNotario, retornoInscripcion];

export const flujo = [
    ['CREADO', 'Creado'],
    [recibido, 'Revisado y listo para envío'],
    [enviado, 'Enviado al Bufete Lainez'],
    [enviadoNotario, 'Enviado al notario'],
    [espera, 'En el Bufete Lainez, en espera de inscripción'],
    [alIp, 'Enviado a inscripción'],
    [completado, 'Documentos completados en el Bufete Lainez'],
    [distribucion, 'En distribución al piso de venta'],
    [paraEntrega, 'En piso de venta, pendiente de entrega al cliente'],
    [entregado, 'Entregado'],
] as const;

const retornos = new Map([
    [retornoBufete, enviado],
    [retornoNotario, enviadoNotario],
    [retornoInscripcion, alIp],
]);
const etiquetas = new Map<string, string>([
    ...flujo,
    [retornoBufete, 'Retornado del Bufete Lainez'],
    [retornoNotario, 'Retornado del notario'],
    [retornoInscripcion, 'Retornado de inscripción'],
    [rechazos[0], 'No procede por venta no cancelada'],
    [rechazos[1], 'No procede por falta de documentación'],
]);

export const transiciones: Record<string, string[]> = {
    CREADO: [recibido, enviado, ...rechazos],
    REENVIADO: [recibido, enviado, ...rechazos],
    [recibido]: [enviado, ...rechazos],
    [enviado]: [enviadoNotario, retornoBufete],
    [enviadoNotario]: [espera, retornoNotario],
    [espera]: [alIp],
    [alIp]: [completado, retornoInscripcion],
    [completado]: [distribucion],
    [distribucion]: [paraEntrega],
    [paraEntrega]: [entregado],
    [retornoBufete]: [enviado],
    [retornoNotario]: [enviadoNotario],
    [retornoInscripcion]: [alIp],
    [rechazos[0]]: ['CREADO'],
    [rechazos[1]]: ['CREADO'],
    RECHAZADO: ['CREADO'],
};

export function seguimiento(estado: string) {
    const retorno = retornos.get(estado);
    const etapa = retorno ?? (estado === 'REENVIADO' || requiereRevision(estado) ? 'CREADO' : estado);
    const indice = flujo.findIndex(([valor]) => valor === etapa);
    return {
        etiqueta: etiquetas.get(estado) ?? estado,
        indice,
        restantes: indice < 0 ? null : flujo.length - 1 - indice,
        detenido: Boolean(retorno) || requiereRevision(estado),
        etapas: flujo.map(([valor, etiqueta]) => ({ valor, etiqueta })),
        acciones: (transiciones[estado] ?? []).map(value => ({
            value,
            label: retorno ? `Reenviar · ${etiquetas.get(value)}` : etiquetas.get(value) ?? value,
            requiereMotivo: requierenMotivo.includes(value),
        })),
    };
}

function requiereRevision(estado: string) {
    return rechazos.includes(estado) || estado === 'RECHAZADO';
}
