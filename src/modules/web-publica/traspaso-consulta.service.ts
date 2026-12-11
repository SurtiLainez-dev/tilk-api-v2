import { ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { seguimiento } from '../traspasos/traspasos-flujo.js';

const ruta = '/utilidades/traspasos';
const motos = `
    SELECT DISTINCT ra.id, ra.serie_sistema serie, a.modelo, m.color, m.chasis
    FROM (
        SELECT cc.remision_articulo_id FROM ventas v
        JOIN contratos_clientes cc ON cc.venta_id = v.id WHERE v.cliente_id = ?
        UNION
        SELECT fc.remision_articulo_id FROM ventas v
        JOIN facturas_contados fc ON fc.venta_id = v.id WHERE v.cliente_id = ?
        UNION
        SELECT mt.remision_articulo_id FROM ventas v
        JOIN proceso_traspasos p ON p.venta_id = v.id
        JOIN motocicletas mt ON mt.id = p.motocicleta_id WHERE v.cliente_id = ?
    ) compras
    JOIN remision_articulos ra ON ra.id = compras.remision_articulo_id
    JOIN motocicletas m ON m.id = (SELECT MIN(mt.id) FROM motocicletas mt WHERE mt.remision_articulo_id = ra.id)
    LEFT JOIN articulos a ON a.id = ra.articulo_id
    WHERE ra.serie_sistema IS NOT NULL AND ra.serie_sistema <> ''
`;

type Moto = { id: string; serie: string; modelo: string | null; color: string | null; chasis: string | null };

@Injectable()
export class TraspasoConsultaService {
    constructor(private readonly db: DataSource, private readonly config: ConfigService) {}

    private firma(payload: string) {
        const key = this.config.get<string>('TILK_TRASPASOS_LINK_SECRET')
            || this.config.get<string>('CHATWOOT_WEBHOOK_SECRET')
            || this.config.get<string>('WHATSAPP_WEBHOOK_SECRET');
        if (!key) throw new ServiceUnavailableException('La consulta de traspasos no está disponible en este momento.');
        return createHmac('sha256', key).update('traspasos-web:v1:' + payload).digest();
    }

    private emitir(cliente: string, serie?: string) {
        const payload = Buffer.from(JSON.stringify({ cliente, serie, exp: Date.now() + 30 * 60_000 })).toString('base64url');
        return payload + '.' + this.firma(payload).toString('base64url');
    }

    private validar(token: unknown, serie?: string): string {
        if (typeof token !== 'string' || !/^[\w-]{1,300}\.[\w-]{43}$/.test(token)) {
            throw new ForbiddenException('Verifica tu acceso para consultar el traspaso.');
        }
        const [payload, firma] = token.split('.');
        if (!timingSafeEqual(Buffer.from(firma, 'base64url'), this.firma(payload))) {
            throw new ForbiddenException('Verifica tu acceso para consultar el traspaso.');
        }
        const datos = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { cliente: string; serie?: string; exp: number };
        if (datos.exp <= Date.now() || (datos.serie && datos.serie !== serie)) {
            throw new ForbiddenException('El enlace venció o no corresponde a esta motocicleta.');
        }
        return datos.cliente;
    }

    async porRecibo(documento: unknown, recibo: unknown) {
        const doc = typeof documento === 'string' ? documento.replace(/[ -]/g, '') : '';
        const codigo = typeof recibo === 'string' ? recibo.trim().replace(/^https:\/\/surtilainez\.com\/(?:surti\/)?qr\//i, '') : '';
        if (!/^\d{13,14}$/.test(doc) || !/^[A-Za-z0-9_-]{15}$/.test(codigo)) {
            throw new ForbiddenException('Revisa el documento y el código de verificación del recibo.');
        }
        const [cliente] = await this.db.query<Array<{ id: string }>>(`
            SELECT CAST(c.id AS CHAR) id FROM verificacion_documentos d
            JOIN recibos r ON r.codigo = d.referencia
            JOIN ventas v ON v.id = r.venta_id JOIN clientes c ON c.id = v.cliente_id
            WHERE BINARY d.token = ? AND d.tipo = 'RECIBO_POSTEO'
              AND (REPLACE(REPLACE(c.identidad, '-', ''), ' ', '') = ?
                   OR (? = 14 AND REPLACE(REPLACE(c.rtn, '-', ''), ' ', '') = ?))
            LIMIT 1
        `, [codigo, doc, doc.length, doc]);
        if (!cliente) throw new ForbiddenException('No pudimos verificar el documento con ese recibo.');
        return { acceso: this.emitir(cliente.id), motos: await this.listar(this.db.manager, cliente.id) };
    }

    async porChasis(documento: unknown, entrada: unknown) {
        const doc = typeof documento === 'string' ? documento.replace(/[ -]/g, '') : '';
        const chasis = typeof entrada === 'string' ? entrada.replace(/[ -]/g, '').toUpperCase() : '';
        if (!/^\d{13,14}$/.test(doc) || !/^[A-Z0-9]{6,40}$/.test(chasis)) {
            throw new ForbiddenException('Revisa la identidad o RTN y el número de chasis.');
        }
        const filas = await this.db.query<Array<{ cliente: string; serie: string }>>(`
            SELECT DISTINCT CAST(c.id AS CHAR) cliente, ra.serie_sistema serie
            FROM proceso_traspasos p
            JOIN ventas v ON v.id = p.venta_id JOIN clientes c ON c.id = v.cliente_id
            JOIN motocicletas m ON m.id = p.motocicleta_id
            JOIN remision_articulos ra ON ra.id = m.remision_articulo_id
            WHERE (REPLACE(REPLACE(c.identidad, '-', ''), ' ', '') = ?
                   OR (? = 14 AND REPLACE(REPLACE(c.rtn, '-', ''), ' ', '') = ?))
              AND UPPER(REPLACE(REPLACE(m.chasis, '-', ''), ' ', '')) = ?
              AND ra.serie_sistema IS NOT NULL AND ra.serie_sistema <> ''
            LIMIT 2
        `, [doc, doc.length, doc, chasis]);
        if (filas.length > 1) throw new ForbiddenException('El chasis coincide con más de una motocicleta. Usa el código QR del recibo para elegir la correcta.');
        const fila = filas[0];
        const enlace = fila && await this.enlace(this.db.manager, fila.cliente, fila.serie);
        if (!enlace) throw new NotFoundException('No encontramos un traspaso con ese documento y chasis.');
        return { enlace };
    }

    listar(manager: EntityManager, cliente: string) {
        return manager.query<Moto[]>(`SELECT CAST(op.id AS CHAR) id, op.serie, op.modelo, op.color, op.chasis
            FROM (${motos}) op ORDER BY op.id LIMIT 200`, [cliente, cliente, cliente]);
    }

    private async expedientes(manager: EntityManager, cliente: string, serie: string) {
        return manager.query<Array<{ codigo: string; estado: string; actualizado: string }>>(`
            SELECT p.cod codigo, p.estado, DATE_FORMAT(COALESCE(p.updated_at, p.created_at), '%Y-%m-%d') actualizado
            FROM proceso_traspasos p JOIN ventas v ON v.id = p.venta_id
            JOIN motocicletas m ON m.id = p.motocicleta_id JOIN remision_articulos ra ON ra.id = m.remision_articulo_id
            WHERE v.cliente_id = ? AND BINARY ra.serie_sistema = ? ORDER BY p.id DESC
        `, [cliente, serie]);
    }

    private async enlace(manager: EntityManager, cliente: string, serie: string) {
        if (!(await this.expedientes(manager, cliente, serie)).length) return null;
        const [fila] = await manager.query<Array<{ slug: string }>>('SELECT slug FROM clientes WHERE id = ?', [cliente]);
        if (!fila?.slug) return null;
        return `${ruta}/${encodeURIComponent(fila.slug)}/${encodeURIComponent(serie)}#${this.emitir(cliente, serie)}`;
    }

    async elegir(token: unknown, serie: unknown) {
        const cliente = this.validar(token);
        const enlace = typeof serie === 'string' && serie.length <= 20 ? await this.enlace(this.db.manager, cliente, serie) : null;
        if (!enlace) throw new NotFoundException('Todavía no hay un traspaso iniciado para esta motocicleta.');
        return { enlace };
    }

    async detalle(token: unknown, slug: unknown, serie: unknown) {
        if (typeof slug !== 'string' || slug.length > 255 || typeof serie !== 'string' || serie.length > 20) {
            throw new NotFoundException('Traspaso no encontrado.');
        }
        const cliente = this.validar(token, serie);
        const [fila] = await this.db.query<Array<{ slug: string }>>('SELECT slug FROM clientes WHERE id = ?', [cliente]);
        const expedientes = fila?.slug === slug ? await this.expedientes(this.db.manager, cliente, serie) : [];
        if (!expedientes.length) throw new NotFoundException('Todavía no hay un traspaso iniciado para esta motocicleta.');
        return { expedientes: expedientes.map(({ estado, ...caso }) => {
            const equivalencias: Record<string, string> = {
                'CASO ENVIADO': 'ENVIADO AL BUFETE LAINEZ',
                'CASO RETORNADO EXITOSAMENTE': 'BUFETE LAINEZ - EN ESPERA DE INSCRIPCION',
                'CASO ENVIADO AL IP': 'ENVIADO A INSCRIPCION',
            };
            const { etiqueta, etapas, indice, detenido, restantes } = seguimiento(equivalencias[estado] ?? estado);
            return { ...caso, estado: etiqueta, etapas: etapas.map(etapa => etapa.etiqueta), indice, detenido, restantes };
        }) };
    }

    async enlaceWhatsapp(manager: EntityManager, cliente: string, idMoto: string) {
        const [moto] = await manager.query<Moto[]>(`SELECT * FROM (${motos}) op WHERE op.id = ? LIMIT 1`,
            [cliente, cliente, cliente, idMoto]);
        const enlace = moto && await this.enlace(manager, cliente, moto.serie);
        return enlace ? 'https://surtilainez.com' + enlace : null;
    }
}
