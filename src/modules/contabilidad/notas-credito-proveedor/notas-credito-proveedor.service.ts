import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';

import { SpacesService } from '../../spaces/spaces.service.js';

const CARPETA_NOTAS = 'Contabilidad/Notas-Credito-Proveedor/';

type NotaPendiente = {
    id: string;
    referencia: string;
    ficha_garantia: string | null;
    proveedor: string;
    articulo: string | null;
    modelo: string | null;
    marca: string | null;
    concepto: string;
    total: number | string;
    fecha_creado: string;
    file: string | null;
};

@Injectable()
export class NotasCreditoProveedorService {
    constructor(
        private readonly db: DataSource,
        private readonly config: ConfigService,
        private readonly permisos: PermisosService,
        private readonly spaces: SpacesService,
    ) {}

    async listarPendientes(usuario: string) {
        await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        const notas = await this.db.query<NotaPendiente[]>(`
            SELECT CAST(nc.id AS CHAR) id, nc.referencia, nc.concepto, nc.total,
                   DATE_FORMAT(nc.fecha_creado, '%Y-%m-%d') fecha_creado, nc.file,
                   fg.cod ficha_garantia, a.nombre_articulo articulo, a.modelo, m.nombre marca,
                   COALESCE(NULLIF(p_nc.nombre, ''), NULLIF(p_fg.nombre, ''),
                            NULLIF(p_marca.nombre, ''), 'Proveedor no identificado') proveedor
            FROM notas_credito_proveedors nc
            LEFT JOIN (
                SELECT num_nota_credito,
                       COALESCE(MIN(CASE WHEN factura_proveedor_id IS NOT NULL THEN id END), MIN(id)) ficha_id
                FROM ficha_garantias
                WHERE num_nota_credito IS NOT NULL
                GROUP BY num_nota_credito
            ) fichas_rel ON fichas_rel.num_nota_credito = nc.id
            LEFT JOIN ficha_garantias fg ON fg.id = fichas_rel.ficha_id
            LEFT JOIN factura_proveedors fp_nc ON fp_nc.id = nc.factura_proveedor_id
            LEFT JOIN proveedors p_nc ON p_nc.id = fp_nc.proveedor_id
            LEFT JOIN factura_proveedors fp_fg ON fp_fg.id = fg.factura_proveedor_id
            LEFT JOIN proveedors p_fg ON p_fg.id = fp_fg.proveedor_id
            LEFT JOIN remision_articulos ra ON ra.id = fg.articulo_id
            LEFT JOIN articulos a ON a.id = ra.articulo_id
            LEFT JOIN marcas m ON m.id = a.marca_id
            LEFT JOIN proveedors p_marca ON p_marca.id = m.proveedor_id
            WHERE nc.factura_proveedor_id IS NULL
            ORDER BY nc.fecha_creado DESC, nc.id DESC
        `);

        return {
            success: true,
            message: 'Notas de crédito pendientes obtenidas correctamente.',
            total: notas.length,
            data: notas.map(({ file, ...nota }) => ({
                ...nota,
                total: Number(nota.total),
                tiene_archivo: Boolean(file?.trim()),
            })),
        };
    }

    async obtenerDocumento(usuario: string, id: string) {
        await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        if (!/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 18446744073709551615n) {
            throw new BadRequestException('Identificador de nota inválido.');
        }

        const [nota] = await this.db.query<{ file: string | null }[]>(
            'SELECT file FROM notas_credito_proveedors WHERE id = ?', [id],
        );
        const archivo = nota?.file?.trim();
        if (!archivo) throw new NotFoundException('La nota no tiene un documento adjunto.');

        const clave = this.clavePrivada(archivo);
        if (clave) return { url: await this.spaces.generarUrlFirmada(clave, 300, 'inline') };

        const url = this.urlArchivo(archivo);
        if (!url) throw new NotFoundException('El documento no está disponible.');
        return { url };
    }

    private clavePrivada(archivo: string): string | null {
        if (archivo.startsWith(CARPETA_NOTAS)) return archivo;
        if (!/^https?:\/\//i.test(archivo)) return null;

        const url = new URL(archivo);
        const endpoint = new URL(this.spaces.getEndpoint());
        const bucket = this.spaces.getBucket();
        const hostsDelBucket = new Set([
            bucket + '.' + endpoint.hostname,
            bucket + '.cdn.' + endpoint.hostname,
        ]);
        const ruta = url.pathname.slice(1);
        const claveCodificada = hostsDelBucket.has(url.hostname)
            ? ruta
            : url.hostname === endpoint.hostname && ruta.startsWith(bucket + '/')
                ? ruta.slice(bucket.length + 1)
                : null;

        if (!claveCodificada) return null;
        const clave = decodeURIComponent(claveCodificada);
        if (!clave.startsWith(CARPETA_NOTAS)) {
            throw new NotFoundException('El archivo no pertenece a las notas de crédito.');
        }
        return clave;
    }

    private urlArchivo(archivo: string): string | null {
        if (/^https?:\/\//i.test(archivo)) return archivo;
        const apiLaravel = this.config.get<string>('LARAVEL_API_URL');
        if (!apiLaravel) return null;
        const base = apiLaravel.replace(/\/+$/, '').replace(/\/api$/i, '');
        return base + '/storage/' + archivo.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
    }
}
