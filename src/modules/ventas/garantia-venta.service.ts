import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { readFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { escaparHtml as e, imprimirHtmlCarta } from '../documentos/contabilidad/pdf-html.js';
import { SpacesService } from '../spaces/spaces.service.js';

interface Bloque {
    tipo: string;
    texto: string;
    imagenes: string[];
}

interface Linea {
    codigo: string;
    articulo: string;
    marca: string | null;
    modelo: string | null;
    serie: string | null;
    cantidad: number;
    version: string | null;
    nombre: string;
    meses: number;
    vence: string;
    pdf_proveedor: string | null;
    contenido: Bloque[] | string;
}

const titulos: Record<string, string> = {
    PASO: 'Pasos para solicitar garantía',
    CUIDADO: 'Recomendaciones y cuidados',
    INCLUYE: 'Qué incluye',
    EXCLUYE: 'Qué no incluye',
};

@Injectable()
export class GarantiaVentaService {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    private async consultar(slug: string) {
        const [venta] = await this.db.query(`
            SELECT v.id, v.cod, DATE_FORMAT(v.created_at,'%Y-%m-%d') fecha, s.nombre sucursal,
                   CONCAT_WS(' ',c.nombres,c.apellidos) cliente,c.identidad,c.direcciones,
                   (SELECT CONCAT_WS(' ',tc.cod_pais,tc.tel) FROM telefonos_clientes tc
                    WHERE tc.cliente_id=c.id ORDER BY tc.is_principal DESC,tc.id LIMIT 1) telefono
            FROM ventas v JOIN clientes c ON c.id=v.cliente_id
            LEFT JOIN sucursals s ON s.id=v.sucursal_id WHERE v.slug=? LIMIT 1
        `, [slug]);
        if (!venta) throw new NotFoundException('No se encontró la venta.');
        const lineas = await this.db.query<Linea[]>(`
            SELECT a.codigo_sistema codigo,a.nombre_articulo articulo,mr.nombre marca,a.modelo,
                   COALESCE(NULLIF(ra.serie_fabricante,''),ra.serie_sistema) serie,fc.cantidad,
                   CAST(pv.id AS CHAR) version,pv.nombre,pv.meses,pv.contenido,pv.pdf_proveedor,
                   DATE_FORMAT(COALESCE(g.vence,DATE_ADD(v.created_at,INTERVAL pv.meses MONTH)),'%Y-%m-%d') vence
            FROM facturas_contados fc JOIN ventas v ON v.id=fc.venta_id JOIN articulos a ON a.id=fc.articulo_id
            LEFT JOIN marcas mr ON mr.id=a.marca_id
            LEFT JOIN remision_articulos ra ON ra.id=fc.remision_articulo_id
            LEFT JOIN venta_articulo_garantias g ON g.linea_id=fc.id
            LEFT JOIN politica_garantia_versiones pv ON pv.id=COALESCE(g.version_id,(
                SELECT p.id FROM motocicletas m
                JOIN factura_proveedors f ON f.id=m.factura_proveedor_id
                JOIN politica_garantia_articulos pa ON pa.proveedor_id=f.proveedor_id AND pa.articulo_id=fc.articulo_id
                JOIN politica_garantia_versiones p ON p.politica_id=pa.politica_id
                WHERE m.remision_articulo_id=ra.id AND f.fecha_facturada<=DATE(v.created_at)
                    AND pa.aplica_desde<=DATE(v.created_at) AND p.aplica_desde<=DATE(v.created_at)
                    AND p.estado='PUBLICADA' AND EXISTS (
                        SELECT 1 FROM cuerpo_factura_proveedors d WHERE d.factura_proveedor_id=f.id AND d.articulo_id=fc.articulo_id
                    )
                ORDER BY p.aplica_desde DESC,p.numero DESC,p.id DESC LIMIT 1
            ))
            WHERE fc.venta_id=? ORDER BY fc.id
        `, [venta.id]);
        return { venta, lineas };
    }

    async revisar(slug: string) {
        const { lineas } = await this.consultar(slug);
        return {
            total: lineas.length,
            pendientes: lineas.filter(l => !l.version).map(({ codigo, articulo, serie }) => ({ codigo, articulo, serie })),
        };
    }

    private async imagen(key: string) {
        const extension = /^sac\/politicas-garantia\/[a-f0-9-]{36}\.(jpg|png|webp)$/.exec(key)?.[1];
        if (!extension) throw new ConflictException('La política incluye una imagen que no se pudo incorporar.');
        const objeto = await this.spaces.getCliente().send(new GetObjectCommand({ Bucket: this.spaces.getBucket(), Key: key }));
        if (!objeto.Body) throw new ConflictException('La política incluye una imagen que no se pudo incorporar.');
        const bytes = await objeto.Body.transformToByteArray();
        return `<img class="ejemplo" alt="Imagen de la política" src="data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${Buffer.from(bytes).toString('base64')}">`;
    }

    async generar(slug: string, aceptarPendientes: boolean) {
        const { venta, lineas } = await this.consultar(slug);
        if (!lineas.some(l => l.version)) throw new ConflictException('No hay políticas aplicables verificadas para esta venta.');
        if (!aceptarPendientes && lineas.some(l => !l.version)) {
            throw new ConflictException('Revisa los artículos cuya política está pendiente de verificar antes de emitir.');
        }

        const grupos = new Map<string, Linea[]>();
        const filas = lineas.map(l => {
            let referencia = 'Pendiente de verificar';
            if (l.version) {
                const clave = `${l.version}:${l.meses}:${l.vence}`;
                if (!grupos.has(clave)) grupos.set(clave, []);
                grupos.get(clave)!.push(l);
                referencia = `Anexo ${String([...grupos.keys()].indexOf(clave) + 1).padStart(2, '0')}`;
            }
            return `<tr>${[l.codigo,l.articulo,l.marca,l.modelo,l.serie,l.cantidad,l.version ? `${l.meses} meses · hasta ${l.vence}` : 'Por verificar',referencia].map(x => `<td>${e(x ?? '—')}</td>`).join('')}</tr>`;
        });
        const anexos = await Promise.all([...grupos.values()].map(async ([primera, ...resto], i) => {
            const articulos = [primera, ...resto];
            const bloques: Bloque[] = typeof primera.contenido === 'string' ? JSON.parse(primera.contenido) : primera.contenido;
            const condiciones = await Promise.all(Object.entries(titulos).map(async ([tipo, titulo]) => {
                const seccion = bloques.filter(b => b.tipo.toUpperCase() === tipo);
                if (!seccion.length) return '';
                const detalles = await Promise.all(seccion.map(async b => `<div class="detalle"><p>${e(b.texto)}</p>${(await Promise.all(b.imagenes.map(key => this.imagen(key)))).join('')}</div>`));
                return `<h3>${titulo}</h3>${detalles.join('')}`;
            }));
            const pdfProveedor = /^https:\/\//i.test(primera.pdf_proveedor ?? '')
                ? `<p><a href="${e(primera.pdf_proveedor)}">Documento de garantía del proveedor</a></p>`
                : '';
            return `<section class="anexo"><h2>ANEXO ${String(i + 1).padStart(2, '0')} — ${e([...new Set(articulos.map(l => l.articulo))].join(' / '))}</h2>
                <strong>${e(primera.nombre)}</strong>
                <ul>${articulos.map(l => `<li>${e([l.codigo,l.articulo,l.marca,l.modelo,l.serie].filter(Boolean).join(' · '))}</li>`).join('')}</ul>
                ${condiciones.join('')}${pdfProveedor}</section>`;
        }));
        const logo = await readFile(new URL('../contabilidad/partidas/assets/logo-lainez.png', import.meta.url));
        const direccion = this.direccion(venta.direcciones);
        return imprimirHtmlCarta(`<!doctype html><html lang="es"><meta charset="utf-8"><style>
            @page { size: Letter portrait; margin: 14mm; }
            * { box-sizing: border-box; }
            body { font: 10pt Arial,sans-serif; color:#17283d; line-height:1.35; margin:0; overflow-wrap:anywhere; }
            header { border-bottom:2px solid #145286; padding-bottom:10px; display:flex; gap:18px; align-items:center; }
            header img { width:115px; height:56px; object-fit:contain; }
            h1 { font-size:20pt; margin:0 0 4px; } h2 { font-size:12pt; margin:0 0 8px; color:#164e78; break-after:avoid; }
            h3 { font-size:10pt; margin:10px 0 4px; break-after:avoid; } p { margin:0 0 7px; }
            .cliente { background:#eef4fa; padding:10px; margin:12px 0; break-inside:avoid; }
            table { width:100%; border-collapse:collapse; font-size:8pt; }
            thead { display:table-header-group; } tr { break-inside:avoid; }
            th,td { padding:6px 4px; text-align:left; border-bottom:1px solid #d7e2eb; } th { color:#fff; background:#184e78; }
            .anexo { margin-top:18px; border-top:1px solid #bdcddd; padding-top:10px; }
            .detalle p { white-space:pre-wrap; } .ejemplo { max-width:100%; max-height:65mm; margin:3px; break-inside:avoid; }
            .firma { break-inside:avoid; margin-top:18px; border-top:1px solid #bdcddd; padding-top:10px; }
            .firmante { text-align:center; margin:40mm auto 0; border-top:1px solid #17283d; width:70mm; padding-top:6px; }
        </style><body>
        <header><img alt="Surtidora Laínez" src="data:image/png;base64,${logo.toString('base64')}"><div><h1>CERTIFICADO DE GARANTÍA</h1>
        Venta ${e(venta.cod)} · ${e(venta.fecha)} · ${e(venta.sucursal)}</div></header>
        <section class="cliente"><h2>Información del cliente</h2><strong>${e(venta.cliente)}</strong><br>
        Identidad ${e(venta.identidad)} · Teléfono ${e(venta.telefono || 'Sin registrar')}
        ${direccion ? `<br>Dirección ${e(direccion)}` : ''}</section>
        <h2>Artículos adquiridos</h2><table><thead><tr>${['Código','Descripción','Marca','Modelo','Serie','Cant.','Vigencia','Referencia'].map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table>
        ${lineas.some(l => !l.version) ? '<p>Los artículos marcados como pendientes requieren verificar su política. Esta anotación no determina su cobertura.</p>' : ''}
        ${anexos.join('')}
        <section class="firma"><h2>DECLARACIÓN DE CONOCIMIENTO Y CONFORMIDAD</h2>
        <p>Declaro que he recibido, leído y comprendido las condiciones, políticas, alcances, restricciones y procedimientos de garantía correspondientes a los artículos detallados en este documento y sus respectivos anexos. Asimismo, confirmo que se me ha proporcionado la información necesaria para conocer el procedimiento aplicable en caso de requerir el servicio de garantía.</p>
        <p>La firma de este documento acredita la recepción y conocimiento de las condiciones descritas, sin limitar los derechos que correspondan al consumidor conforme a la legislación aplicable.</p>
        <div class="firmante"><strong>${e(venta.cliente)}</strong><br>${e(venta.identidad)}<br>FIRMA DEL CLIENTE</div></section>
        </body></html>`);
    }

    private direccion(valor: unknown): string {
        let dato = valor;
        if (typeof valor === 'string') {
            try {
                dato = JSON.parse(valor);
            } catch {
                return valor.trim();
            }
        }
        const registros = Array.isArray(dato) ? dato : [dato];
        for (const registro of registros) {
            const texto = typeof registro === 'string' ? registro : registro?.direccion_completa ?? registro?.direccion ?? registro?.detalle;
            if (typeof texto === 'string' && texto.trim()) return texto.trim();
        }
        return '';
    }
}
