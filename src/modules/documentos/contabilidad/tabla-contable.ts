import { readFile } from 'node:fs/promises';
import { dineroACentavos } from '../../contabilidad/motor/utils/dinero.util.js';
import type { Linea, Partida } from '../../contabilidad/partidas/partidas.service.js';
import { completarHtml, escaparHtml } from './pdf-html.js';

const formatoEntero = new Intl.NumberFormat('es-HN');
export const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');

export function montoContable(centavos: bigint): string {
    return 'L ' + formatoEntero.format(centavos / 100n) + '.' + String(centavos % 100n).padStart(2, '0');
}

export function leerBloqueContable(nombre: 'movimiento-contable' | 'bloque-libro-diario') {
    return readFile(new URL('./templates/' + nombre + '.html', import.meta.url), 'utf8');
}

export function filasContables(plantilla: string, partida: Partida & { movimientos: Linea[] }): string {
    return partida.movimientos.map(mov => {
        const debe = dineroACentavos(mov.debe);
        const haber = dineroACentavos(mov.haber);
        const detalle = [mov.descripcion, mov.sucursal !== partida.sucursal ? mov.sucursal : null].filter(Boolean).join(' · ');
        return completarHtml(plantilla, {
            CODIGO: escaparHtml(mov.codigo), CUENTA: escaparHtml(mov.cuenta), DETALLE: escaparHtml(detalle),
            DEBE: debe ? montoContable(debe) : '', HABER: haber ? montoContable(haber) : '',
            SANGRIA: haber && !debe ? 'haber' : '',
        });
    }).join('');
}
