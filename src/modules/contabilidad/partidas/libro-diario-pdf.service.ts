import { Injectable } from '@nestjs/common';
import { completarHtml, escaparHtml, generarPdfHtml } from '../../documentos/contabilidad/pdf-html.js';
import { fechaCorta, filasContables, leerBloqueContable, montoContable } from '../../documentos/contabilidad/tabla-contable.js';
import { dineroACentavos } from '../motor/utils/dinero.util.js';
import type { Linea, Partida } from './partidas.service.js';

@Injectable()
export class LibroDiarioPdfService {
    async generar(datos: { desde: string; hasta: string; items: Array<Partida & { movimientos: Linea[] }> }): Promise<Buffer> {
        const [fila, bloque] = await Promise.all([leerBloqueContable('movimiento-contable'), leerBloqueContable('bloque-libro-diario')]);
        let totalDebe = 0n;
        let totalHaber = 0n;
        const partidas = datos.items.map(partida => {
            const debe = dineroACentavos(partida.total_debe);
            const haber = dineroACentavos(partida.total_haber);
            totalDebe += debe;
            totalHaber += haber;
            const encabezado = [fechaCorta(partida.fecha), partida.correlativo, partida.sucursal ?? 'General',
                partida.estado === 'REVERTIDA' ? 'Revertida' : null, partida.original ? 'Reversión de ' + partida.original : null,
            ].filter(Boolean).join(' | ');
            return completarHtml(bloque, {
                ENCABEZADO: escaparHtml(encabezado), CONCEPTO: escaparHtml(partida.concepto),
                MOVIMIENTOS: filasContables(fila, partida), DEBE: montoContable(debe), HABER: montoContable(haber),
            });
        });
        return generarPdfHtml('libro-diario', {
            RANGO: fechaCorta(datos.desde) + ' al ' + fechaCorta(datos.hasta),
            PARTIDAS: partidas.join('') || '<tbody><tr><td colspan="4">No hay partidas en el rango consultado.</td></tr></tbody>',
            DEBE: montoContable(totalDebe), HABER: montoContable(totalHaber),
        }, true);
    }
}
