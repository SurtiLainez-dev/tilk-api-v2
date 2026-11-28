import { Injectable } from '@nestjs/common';
import { escaparHtml, generarPdfHtml } from '../../documentos/contabilidad/pdf-html.js';
import { fechaCorta, filasContables, leerBloqueContable, montoContable } from '../../documentos/contabilidad/tabla-contable.js';
import { dineroACentavos } from '../motor/utils/dinero.util.js';
import type { Linea, Partida } from './partidas.service.js';

@Injectable()
export class PartidaPdfService {
    async generar(partida: Partida & { movimientos: Linea[] }): Promise<Buffer> {
        const plantillaFila = await leerBloqueContable('movimiento-contable');
        return generarPdfHtml('partida-contable', {
            CORRELATIVO: escaparHtml(partida.correlativo), FECHA: fechaCorta(partida.fecha),
            ESTADO: partida.estado === 'REVERTIDA' ? 'Revertida' : 'Contabilizada',
            SUCURSAL: escaparHtml(partida.sucursal ?? 'General'), USUARIO: escaparHtml(partida.usuario),
            OPERACION: escaparHtml(partida.tipo_operacion.replaceAll('_', ' ')),
            MODULO: escaparHtml(partida.modulo.replaceAll('_', ' ')),
            REFERENCIA: escaparHtml(partida.referencia), ORIGINAL: escaparHtml(partida.original ?? '-'),
            CONCEPTO: escaparHtml(partida.concepto), MOVIMIENTOS: filasContables(plantillaFila, partida),
            NUM_FILAS: String(partida.movimientos.length),
            DEBE: montoContable(dineroACentavos(partida.total_debe)),
            HABER: montoContable(dineroACentavos(partida.total_haber)),
        }, true);
    }
}
