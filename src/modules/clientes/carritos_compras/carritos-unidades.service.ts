import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Injectable()
export class CarritosUnidadesService {
    constructor(private readonly db: DataSource) {}

    async separar(slug: string, lineaId: string) {
        if (!/^[1-9]\d{0,19}$/.test(lineaId)) throw new BadRequestException('Línea inválida.');
        return this.db.transaction(async manager => {
            const [carrito] = await manager.query('SELECT id,estado,estado_visible FROM carrito_compras WHERE slug=? FOR UPDATE', [slug]);
            if (!carrito) throw new NotFoundException('Carrito no encontrado.');
            if (carrito.estado !== 'ABIERTO' || Number(carrito.estado_visible) !== 1) throw new ConflictException('Solo se pueden editar carritos abiertos.');
            const [linea] = await manager.query(`SELECT * FROM cuerpo_carrito_compras
                WHERE id=? AND carrito_compra_id=? AND estado=1 FOR UPDATE`, [lineaId, carrito.id]);
            if (!linea) throw new NotFoundException('Artículo no encontrado en el carrito.');
            const cantidad = Number(linea.cantidad);
            if (cantidad === 1) return { ok: true };
            if (!Number.isSafeInteger(cantidad) || cantidad < 2 || cantidad > 100 ||
                linea.remision_articulo_id || linea.tipo_linea !== 'NORMAL' || Number(linea.descuento_monto) !== 0 ||
                Number(linea.descuento_porcentaje) !== 0) {
                throw new ConflictException('Esta línea no puede separarse. Revisa su cantidad, descuentos o serie vinculada.');
            }
            const [regalia] = await manager.query('SELECT id FROM carrito_compra_regalias WHERE cuerpo_carrito_compra_id=? LIMIT 1', [lineaId]);
            if (regalia) throw new ConflictException('Quita la regalía de esta línea antes de separarla.');
            await manager.query(`UPDATE carrito_compra_planes SET estado=0,fecha_desactivado=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP
                WHERE carrito_compra_id=? AND cuerpo_carrito_compra_id=? AND estado=1`, [carrito.id, lineaId]);
            await manager.query(`UPDATE cuerpo_carrito_compras SET cantidad=1,unidad_numero=1,
                tk2_precio_plan_id=NULL,precio_final=precio_contado,subtotal=precio_contado,total=precio_contado,
                detalle_plan=NULL,estado_credito='SIN_PLAN',frecuencia_pago_aplicada=NULL,plazo_meses_aplicado=0,
                cantidad_cuotas_aplicada=0,tasa_interes_aplicada=0,prima_aplicada=0,monto_financiado=0,cuota_calculada=0,
                total_credito_linea=0,preview_cuotas=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?`, [lineaId]);
            await manager.query(`INSERT INTO cuerpo_carrito_compras
                (carrito_compra_id,articulo_id,tk2_precio_id,cantidad,precio_costo,precio_contado,precio_final,subtotal,total,
                 detalle_precio,tipo_linea,unidad_numero,estado_credito,estado,created_at,updated_at)
                VALUES ${Array.from({length:cantidad-1}, () => "(?,?,?,1,?,?,?,?,?,?,'NORMAL',?,'SIN_PLAN',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").join(',')}`,
                Array.from({length:cantidad-1}, (_,i) => [
                    carrito.id,linea.articulo_id,linea.tk2_precio_id,linea.precio_costo,linea.precio_contado,linea.precio_contado,
                    linea.precio_contado,linea.precio_contado,typeof linea.detalle_precio === 'string' ? linea.detalle_precio : JSON.stringify(linea.detalle_precio),i+2,
                ]).flat());
            await manager.query(`UPDATE carrito_compras c JOIN (
                SELECT carrito_compra_id, SUM(subtotal) subtotal,SUM(total) total,SUM(descuento_monto) descuento,
                       SUM(prima_aplicada) prima,SUM(monto_financiado) capital,SUM(cuota_calculada) cuota,SUM(total_credito_linea) credito
                FROM cuerpo_carrito_compras WHERE carrito_compra_id=? AND estado=1 GROUP BY carrito_compra_id
            ) l ON l.carrito_compra_id=c.id SET c.subtotal=l.subtotal,c.total_neto=l.total,c.descuento=l.descuento,
                c.prima_total=l.prima,c.total_financiar=l.capital,c.cuota_total=l.cuota,c.total_credito=l.credito,c.updated_at=CURRENT_TIMESTAMP`, [carrito.id]);
            return { ok: true };
        });
    }
}
