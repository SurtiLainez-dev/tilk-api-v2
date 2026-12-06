import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

const camposPrecio = [
    'precio_costo', 'costos_administrativos', 'precio_gravado', 'procentaje_ganancia',
    'ganancia', 'precio_contado', 'precio_online', 'procentaje_descuento', 'maximo_descuento',
] as const;

@Injectable()
export class ConfiguracionPreciosService {
    constructor(private readonly db: DataSource) {}

    async consultar(codigo: string) {
        const [articulo] = await this.db.query(`
            SELECT a.id, a.codigo_sistema, a.nombre_articulo AS nombre, a.modelo,
                   a.is_motocicleta, m.nombre AS marca, p.nombre AS proveedor
            FROM articulos a
            LEFT JOIN marcas m ON m.id = a.marca_id
            LEFT JOIN proveedors p ON p.id = m.proveedor_id
            WHERE a.codigo_sistema = ? LIMIT 1
        `, [codigo]);
        if (!articulo) throw new NotFoundException('Artículo no encontrado.');
        const [[precio], impuestos, [compra]] = await Promise.all([
            this.db.query('SELECT * FROM tk2_precios WHERE articulo_id = ? AND estado = 1 ORDER BY id DESC LIMIT 1', [articulo.id]),
            this.db.query('SELECT * FROM impuestos ORDER BY nombre'),
            this.db.query('SELECT precio_unitario FROM cuerpo_factura_proveedors WHERE articulo_id = ? ORDER BY id DESC LIMIT 1', [articulo.id]),
        ]);
        const planes = precio ? await this.db.query(`
            SELECT * FROM tk2_precio_planes WHERE tk2_precio_id = ? AND estado = 1
            ORDER BY prioridad DESC, orden, id
        `, [precio.id]) : [];
        return {
            ok: true, articulo, precio: precio ?? null, impuestos, ultimoPrecioCosto: compra?.precio_unitario ?? 0,
            planes: planes.map((plan: Record<string, unknown>) => ({
                ...plan, sucursales: typeof plan.sucursales === 'string' ? JSON.parse(plan.sucursales) : plan.sucursales,
            })),
        };
    }

    private importe(valor: unknown, campo: string, maximo = 9999999999.99): number {
        const numero = typeof valor === 'number' || typeof valor === 'string' && valor.trim() ? Number(valor) : NaN;
        if (!Number.isFinite(numero) || numero < 0 || numero > maximo) {
            throw new BadRequestException(`El campo ${campo} contiene un importe inválido.`);
        }
        return Math.round(numero * 100) / 100;
    }

    async guardar(codigo: string, body: Record<string, unknown>, usuario: string) {
        if (!body || this.importe(body.precio_contado, 'precio_contado') <= 0) {
            throw new BadRequestException('El precio de contado debe ser mayor que cero.');
        }
        const valores = camposPrecio.map(campo => {
            if (campo === 'precio_online' && body[campo] == null) return null;
            return this.importe(body[campo] ?? 0, campo, campo.startsWith('procentaje_') ? 9999.99 : undefined);
        });
        const gasto = body.gastos_administrativos_venta_contado == null
            ? null : this.importe(body.gastos_administrativos_venta_contado, 'gastos_administrativos_venta_contado');
        const impuesto = body.impuesto_id == null ? null : String(body.impuesto_id);
        if (impuesto !== null && !/^[1-9]\d*$/.test(impuesto)) throw new BadRequestException('El impuesto no es válido.');

        return this.db.transaction(async manager => {
            const [articulo] = await manager.query(
                'SELECT id, is_motocicleta FROM articulos WHERE codigo_sistema = ? LIMIT 1 FOR UPDATE', [codigo],
            );
            if (!articulo) throw new NotFoundException('Artículo no encontrado.');
            if (impuesto !== null) {
                const [configuracion] = await manager.query('SELECT id FROM impuestos WHERE id = ?', [impuesto]);
                if (!configuracion) throw new BadRequestException('El impuesto no existe.');
            }
            const [activo] = await manager.query(
                'SELECT * FROM tk2_precios WHERE articulo_id = ? AND estado = 1 ORDER BY id DESC LIMIT 1 FOR UPDATE',
                [articulo.id],
            );
            const gastoContado = Number(articulo.is_motocicleta) === 1
                ? gasto ?? activo?.gastos_administrativos_venta_contado ?? null : null;
            if (activo && String(activo.impuesto_id ?? '') === String(impuesto ?? '') &&
                camposPrecio.every((campo, indice) => valores[indice] === (activo[campo] == null ? null : Number(activo[campo])))) {
                await manager.query(`
                    UPDATE tk2_precios SET gastos_administrativos_venta_contado = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
                `, [gastoContado, activo.id]);
                return { ok: true, precio_id: String(activo.id) };
            }
            if (activo) {
                await manager.query('UPDATE tk2_precios SET estado = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [activo.id]);
                await manager.query('UPDATE tk2_precio_planes SET estado = 0, updated_at = CURRENT_TIMESTAMP WHERE tk2_precio_id = ? AND estado = 1', [activo.id]);
            }
            const resultado = await manager.query(`
                INSERT INTO tk2_precios (articulo_id, user_id, impuesto_id, ${camposPrecio.join(', ')},
                    gastos_administrativos_venta_contado, estado, created_at, updated_at)
                VALUES (?, ?, ?, ${camposPrecio.map(() => '?').join(', ')}, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `, [articulo.id, usuario, impuesto, ...valores, gastoContado]);
            return { ok: true, precio_id: String(resultado.insertId) };
        });
    }
}
