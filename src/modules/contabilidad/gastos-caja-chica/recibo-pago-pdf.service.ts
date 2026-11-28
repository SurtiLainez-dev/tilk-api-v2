import { Injectable } from '@nestjs/common';
import { escaparHtml, generarPdfHtml } from '../../documentos/contabilidad/pdf-html.js';

function navegador(agente: string): string {
    const identificadores: [RegExp, string][] = [
        [/\b(?:Edg|EdgA|EdgiOS|Edge)\/([\d.]+)/, 'Microsoft Edge'],
        [/\b(?:OPR|OPiOS)\/([\d.]+)/, 'Opera'],
        [/\bSamsungBrowser\/([\d.]+)/, 'Samsung Internet'],
        [/\b(?:Firefox|FxiOS)\/([\d.]+)/, 'Firefox'],
        [/\b(?:Chrome|CriOS)\/([\d.]+)/, 'Chrome'],
        [/\bVersion\/([\d.]+).*\bSafari\//, 'Safari'],
    ];
    for (const [patron, nombre] of identificadores) {
        const coincidencia = agente.match(patron);
        if (coincidencia) return nombre + ' ' + coincidencia[1];
    }
    return 'No identificado';
}

function datosAuditoria(json?: string) {
    try {
        const a = JSON.parse(json ?? 'null') as Record<string, unknown> | null;
        if (!a) return null;
        const dato = (valor: unknown) => typeof valor === 'string' && valor.trim() ? valor : 'Sin registro';
        const canal = a.canal === 'ENLACE' ? 'Enlace de correo' : a.canal === 'CONTABILIDAD' ? 'Contabilidad' : 'Sin registro';
        return {
            dispositivo: dato(a.dispositivo), sistema: dato(a.sistema_operativo),
            navegador: navegador(typeof a.agente === 'string' ? a.agente : ''),
            ip: dato(a.ip), canal,
        };
    } catch {
        return null;
    }
}

@Injectable()
export class ReciboPagoPdfService {
    generar(r: Record<string, string>): Promise<Buffer> {
        const auditoria = datosAuditoria(r.auditoria);
        const campos = {
            CORRELATIVO: r.correlativo,
            IMPORTE: 'L ' + Number(r.importe).toLocaleString('es-HN', { minimumFractionDigits: 2 }),
            LUGAR_FECHA: r.lugar + ' · ' + r.fecha.split('-').reverse().join('/'),
            BENEFICIARIO: r.beneficiario,
            CONCEPTO: r.concepto,
            PAGADO_POR: r.pagado_por,
            TIPO_GASTO: r.tipo,
            SOLICITANTE: r.solicitante,
            COMENTARIO: r.comentario,
            AUTORIZADO: r.autorizador + ' · ' + r.resuelto_at + ' (Honduras)',
            AUDITORIA: auditoria
                ? auditoria.dispositivo + ' · ' + auditoria.sistema + ' · ' + auditoria.navegador +
                    '\nIP registrada ' + auditoria.ip + ' · Canal ' + auditoria.canal
                : 'Sin datos de auditoría registrados.',
            DENSIDAD: [r.lugar, r.beneficiario, r.pagado_por, r.tipo, r.solicitante, r.concepto, r.comentario]
                .join('').length > 720 ? 'compacto' : '',
        };
        return generarPdfHtml('recibo-pago',
            Object.fromEntries(Object.entries(campos).map(([clave, valor]) => [clave, escaparHtml(valor)])));
    }
}
