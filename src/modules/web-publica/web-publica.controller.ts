import { Controller, Get, Header, NotFoundException, Param, StreamableFile } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Public } from '../../auth/decorators/public.decorator.js';
import { DocumentosService } from '../documentos/documentos.service.js';
import { CajaAnticiposPdfService } from '../documentos/caja/caja-anticipos-pdf.service.js';

@Public()
@Controller('web')
export class WebPublicaController {
    constructor(
        private readonly db: DataSource,
        private readonly documentos: DocumentosService,
        private readonly anticipos: CajaAnticiposPdfService,
    ) {}

    @Get('banners_activos')
    async banners() {
        const data = await this.db.query(`
            SELECT id, pre_titulo, pre_precio, detalle, sub_title_1, sub_title_2,
                   sub_precio, btn, btn_titulo, img_back, img, ruta, color
            FROM web_banners WHERE estado = '1' ORDER BY id
        `);
        return { ok: true, data };
    }

    @Get('home')
    async home() {
        return { banners: (await this.banners()).data };
    }

    @Get('categorias')
    async categorias() {
        const [familias, subfamilias] = await Promise.all([
            this.db.query<{ id: number; nombre: string; codigo: number; img: string | null }[]>('SELECT id, nombre, codigo, img FROM familia_articulos WHERE is_online = 1 ORDER BY nombre'),
            this.db.query('SELECT id, nombre, codigo, img, familia_articulo_id FROM sub_familia_articulos WHERE is_online = 1 ORDER BY nombre'),
        ]);
        const grupos = new Map<string, unknown[]>();
        for (const item of subfamilias) {
            const key = String(item.familia_articulo_id);
            const grupo = grupos.get(key) ?? [];
            grupo.push(item);
            grupos.set(key, grupo);
        }
        return { ok: true, data: familias.map(familia => ({
            ...familia, subcategorias: grupos.get(String(familia.id)) ?? [],
        })) };
    }

    private async reciboQr(token: string) {
        if (!/^[A-Za-z0-9_-]{15}$/.test(token)) throw new NotFoundException('No se encontró el recibo.');
        const [doc] = await this.db.query(`
            SELECT d.id, d.referencia, d.detalle, d.tipo, hc.tipo_documento
            FROM verificacion_documentos d
            JOIN recibos r ON r.codigo = d.referencia
            JOIN historial_cajas hc ON hc.recibo_id = r.id
            WHERE d.token = ? AND BINARY d.token = ? AND hc.tipo_documento IN (2, 5) AND hc.tipo = 0 AND hc.cajas_id = r.caja_id
              AND LOWER(d.url_verificacion) LIKE '%recibo=%'
            LIMIT 1
        `, [token, token]);
        if (!doc) throw new NotFoundException('No se encontró el recibo.');
        return doc;
    }

    @Get('qr/:token')
    @Header('Cache-Control', 'no-store')
    async validarQr(@Param('token') token: string) {
        const doc = await this.reciboQr(token);
        await this.db.query(
            'UPDATE verificacion_documentos SET cant_verificado = COALESCE(cant_verificado, 0) + 1 WHERE id = ?',
            [doc.id],
        );
        return { referencia: doc.referencia, detalle: doc.detalle, tipo: doc.tipo };
    }

    @Get('qr/:token/pdf')
    @Header('Cache-Control', 'no-store')
    async descargarQr(@Param('token') token: string) {
        const doc = await this.reciboQr(token);
        const pdf = Number(doc.tipo_documento) === 5
            ? await this.anticipos.generar(doc.referencia)
            : await this.documentos.generarRecibo(doc.referencia);
        return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline' });
    }
}
