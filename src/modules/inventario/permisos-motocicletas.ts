import { BadRequestException, Controller, Get, Header, Injectable, NotFoundException, Param, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { escaparHtml, imprimirHtmlCarta } from '../documentos/contabilidad/pdf-html.js';

interface MotocicletaVendida {
    id: string;
    cuenta: string | null;
    cliente: string | null;
    identidad: string | null;
    direccion: string | null;
    chasis: string;
    motor: string;
}

const seleccion = `
    SELECT CAST(m.id AS CHAR) AS id, m.chasis, m.motor, m.placa, m.anio, m.cilindraje,
           COALESCE(NULLIF(m.color, ''), r.color) AS color, a.nombre_articulo, a.modelo, marca.nombre AS marca,
           CAST(v.id AS CHAR) AS venta_id, v.cod AS cuenta, v.tipo_venta, DATE_FORMAT(v.created_at, '%Y-%m-%d') AS fecha_venta,
           CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente, c.identidad,
           s.nombre AS sucursal, s.direccion_completa AS direccion
    FROM motocicletas m
    JOIN remision_articulos r ON r.id = m.remision_articulo_id
    JOIN articulos a ON a.id = r.articulo_id
    LEFT JOIN marcas marca ON marca.id = a.marca_id
    LEFT JOIN facturas_contados fc ON fc.id = (
        SELECT detalle.id FROM facturas_contados detalle
        WHERE detalle.remision_articulo_id = r.id ORDER BY detalle.id DESC LIMIT 1
    )
    LEFT JOIN ventas v ON v.id = fc.venta_id
    LEFT JOIN clientes c ON c.id = v.cliente_id
    LEFT JOIN sucursals s ON s.id = v.sucursal_id
    WHERE r.estado_articulo_id = 5
`;

@Injectable()
export class PermisosMotocicletasService {
    constructor(private readonly db: DataSource) {}

    async listar(buscar = '', pagina = '1') {
        const numero = Number(pagina);
        if (typeof buscar !== 'string' || buscar.length > 100 || !Number.isSafeInteger(numero) || numero < 1 || numero > 100000) {
            throw new BadRequestException('La búsqueda o la página no son válidas.');
        }
        const termino = '%' + buscar.trim().replace(/[!%_]/g, '!$&') + '%';
        const filtro = buscar.trim() ? ` AND (
            m.chasis LIKE ? ESCAPE '!' OR m.motor LIKE ? ESCAPE '!' OR m.placa LIKE ? ESCAPE '!'
            OR v.cod LIKE ? ESCAPE '!' OR c.identidad LIKE ? ESCAPE '!'
            OR CONCAT_WS(' ', c.nombres, c.apellidos) LIKE ? ESCAPE '!'
            OR a.nombre_articulo LIKE ? ESCAPE '!'
        )` : '';
        const filas = await this.db.query<MotocicletaVendida[]>(seleccion + filtro + ' ORDER BY m.id DESC LIMIT 26 OFFSET ?', [
            ...(filtro ? Array(7).fill(termino) : []), (numero - 1) * 25,
        ]);
        return {
            items: filas.slice(0, 25).map(({ identidad, direccion, ...item }) => ({
                ...item, imprimible: Boolean(item.cuenta && item.cliente && identidad && item.chasis && item.motor),
            })),
            siguiente: filas.length > 25,
        };
    }

    async pdf(id: string, registrar = false) {
        if (!/^[1-9]\d{0,19}$/.test(id)) throw new BadRequestException('Motocicleta inválida.');
        const { moto, permiso } = await this.db.transaction(async manager => {
            await manager.query('SELECT id FROM motocicletas WHERE id = ? FOR UPDATE', [id]);
            const [moto] = await manager.query(seleccion + ' AND m.id = ?', [id]);
            if (!moto?.cuenta || !moto.cliente || !moto.identidad || !moto.chasis || !moto.motor) {
                throw new NotFoundException('La motocicleta vendida requiere una cuenta, un cliente identificado, chasis y motor.');
            }
            const [existente] = await manager.query(
                `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS registrado,
                        DATE_FORMAT(fecha_vencimiento, '%Y-%m-%d') AS vence
                 FROM permiso_circulars WHERE venta_id = ? AND motocicleta_id = ?
                 ORDER BY id DESC LIMIT 1 FOR UPDATE`, [moto.venta_id, id],
            );
            if (existente) return { moto, permiso: existente };
            if (!registrar) throw new NotFoundException('El permiso aún no está registrado.');
            const registrado = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Tegucigalpa' }).format(new Date());
            const limite = new Date(registrado + 'T00:00:00Z');
            limite.setUTCDate(limite.getUTCDate() + 30);
            const vence = limite.toISOString().slice(0, 10);
            await manager.query(
                `INSERT INTO permiso_circulars (venta_id, motocicleta_id, cod, fecha_vencimiento, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [moto.venta_id, id, 'TK-' + randomBytes(6).toString('hex').toUpperCase(), vence, registrado, registrado],
            );
            return { moto, permiso: { registrado, vence } };
        });
        const cargarImagen = async (nombre: string) => {
            const archivo = await readFile(new URL('../contabilidad/partidas/assets/' + nombre, import.meta.url));
            return 'data:image/png;base64,' + archivo.toString('base64');
        };
        const [logo, firma] = await Promise.all([cargarImagen('logo-lainez.png'), cargarImagen('firma-gerencia-permiso.png')]);
        const formatear = (fecha: string) => new Intl.DateTimeFormat('es-HN', { dateStyle: 'long', timeZone: 'UTC' })
            .format(new Date(fecha + 'T00:00:00Z'));
        const campos = [
            ['Cuenta de venta', moto.cuenta], ['Fecha de venta', moto.fecha_venta],
            ['Tipo de venta', Number(moto.tipo_venta) === 1 ? 'Contado' : Number(moto.tipo_venta) === 2 ? 'Crédito' : '—'],
            ['Motocicleta', moto.nombre_articulo], ['Marca', moto.marca], ['Modelo', moto.modelo],
            ['Año', moto.anio], ['Color', moto.color], ['Cilindraje', moto.cilindraje],
            ['Chasis', moto.chasis], ['Motor', moto.motor], ['Placa', moto.placa || 'En trámite'],
        ];
        const filas = campos.map(([label, value]) => '<tr><th>' + label + '</th><td>' + escaparHtml(value || '—') + '</td></tr>').join('');
        return imprimirHtmlCarta(`<!doctype html><html lang="es"><meta charset="utf-8"><style>
            @page{size:letter;margin:18mm}body{font:14px Arial,sans-serif;color:#172633}
            header{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #f7ba3e;padding-bottom:16px}
            header img{width:175px;max-height:74px;object-fit:contain}header div{text-align:right;max-width:280px}
            h1{font-size:21px;text-align:center;margin:32px 0 24px}p{line-height:1.55}
            table{border-collapse:collapse;width:100%;margin:18px 0}th,td{text-align:left;border-bottom:1px solid #dde5e9;padding:6px 12px}
            th{width:36%;background:#f3f6f8}.firma{text-align:center;margin-top:14px}.firma img{display:block;margin:auto;width:185px}
        </style><body><header><img alt="Surtidora Laínez" src="${logo}"><div><strong>${escaparHtml(moto.sucursal)}</strong><br>${escaparHtml(moto.direccion)}</div></header>
        <h1>Constancia para circular sin placa</h1>
        <p>Surtidora Laínez hace constar que vendió a <strong>${escaparHtml(moto.cliente)}</strong>,
        con documento de identidad <strong>${escaparHtml(moto.identidad)}</strong>, la motocicleta descrita a continuación.</p>
        <table>${filas}</table>
        <p><strong>Fecha de registro:</strong> ${escaparHtml(formatear(permiso.registrado))}<br>
        <strong>Fecha de vencimiento:</strong> ${escaparHtml(formatear(permiso.vence))}</p>
        <p>Se extiende esta constancia de venta para los trámites correspondientes ante el Instituto de la Propiedad.</p>
        <div class="firma"><img alt="Firma de Gerencia General" src="${firma}"><strong>Lic. Geronimo Santos</strong><br>Gerente General</div>
        </body></html>`);
    }
}

@Controller('gestiones/permisos-motocicletas')
export class PermisosMotocicletasController {
    constructor(private readonly servicio: PermisosMotocicletasService, private readonly permisos: PermisosService) {}

    @Get()
    async listar(@Req() request: { user: { id: number } }, @Query('buscar') buscar?: string, @Query('pagina') pagina?: string) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'tilk');
        return this.servicio.listar(buscar, pagina);
    }

    @Get(':id/pdf')
    @Header('Cache-Control', 'no-store')
    async pdf(@Req() request: { user: { id: number } }, @Param('id') id: string) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'tilk');
        return this.archivo(id, false);
    }

    @Post(':id/pdf')
    @Header('Cache-Control', 'no-store')
    async registrar(@Req() request: { user: { id: number } }, @Param('id') id: string) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'tilk');
        return this.archivo(id, true);
    }

    private async archivo(id: string, registrar: boolean) {
        return new StreamableFile(await this.servicio.pdf(id, registrar), {
            type: 'application/pdf', disposition: 'inline; filename="constancia-motocicleta-' + id + '.pdf"',
        });
    }
}
