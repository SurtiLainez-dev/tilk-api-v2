import { BadRequestException, Body, Controller, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { CajaDistribucionService } from './caja-distribucion.service.js';
import { CajaOperacionPagoService } from './caja-operacion-pago.service.js';
import { PostearCuentaProcesarService } from './postear_cuenta/postear-cuenta-procesar.service.js';

const cajaId = '47';
const usuarioCaja = '413';

@Controller('contabilidad/notas-en-cuenta')
export class NotasEnCuentaController {
    constructor(
        private readonly db: DataSource,
        private readonly permisos: PermisosService,
        private readonly distribucion: CajaDistribucionService,
        private readonly operaciones: CajaOperacionPagoService,
        private readonly posteo: PostearCuentaProcesarService,
    ) {}

    private async nota(slug: string, usuario: string) {
        await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        const [nota] = await this.db.query(`
            SELECT nc.codigo, nc.saldo_disponible, nc.estado,
                   DATE_FORMAT(nc.fecha_vencimiento, '%Y-%m-%d') AS vencimiento, v.slug AS venta_slug
            FROM nota_credito_clientes nc
            JOIN ventas v ON v.id = nc.venta_id AND v.cliente_id = nc.cliente_id
            WHERE nc.slug = ? AND nc.tipo = 1 AND nc.modalidad = 'CUENTA'
            LIMIT 1
        `, [slug]);
        if (!nota) throw new NotFoundException('No se encontró una nota vinculada a esta cuenta.');
        return nota;
    }

    @Post(':slug/distribuir')
    async distribuir(@Param('slug') slug: string, @Req() req: AuthenticatedRequest) {
        const usuario = String(req.user.id);
        const nota = await this.nota(slug, usuario);
        if (Number(nota.estado) !== 1 || Number(nota.saldo_disponible) <= 0 ||
            (nota.vencimiento && nota.vencimiento < fechaHonduras().fecha)) {
            throw new BadRequestException('La nota no tiene saldo aplicable.');
        }
        const monto = Number(nota.saldo_disponible).toFixed(2);
        const resultado = await this.distribucion.consultarDistribucion(nota.venta_slug, monto);
        const firma = createHash('sha256').update(JSON.stringify(resultado.distribucion.map(item => [
            item.pago_id, item.tipo, Number(item.pagara).toFixed(2),
            Number(item.pendiente).toFixed(2), Number(item.saldo).toFixed(2),
        ]))).digest('hex');
        const operacion = await this.operaciones.crearOperacion({
            venta_slug: nota.venta_slug, monto, caja_id: cajaId, user_id: usuarioCaja,
            contexto_contabilidad: JSON.stringify([usuario, slug, firma]),
        });
        return { ...resultado, monto, firma, operacion_id: operacion.operacion_id };
    }

    @Post(':slug/aplicar')
    async aplicar(@Param('slug') slug: string, @Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
        const usuario = String(req.user.id);
        const nota = await this.nota(slug, usuario);
        if (typeof body?.firma !== 'string' || !/^[\da-f]{64}$/.test(body.firma) ||
            typeof body.monto !== 'string' || typeof body.operacion_id !== 'string') {
            throw new BadRequestException('Vuelve a consultar la distribución de la nota.');
        }
        return this.posteo.procesarPago({
            operacion_id: body.operacion_id, venta_slug: nota.venta_slug, monto: body.monto,
            forma_pago_id: '12', notas_credito: [{ slug, monto: body.monto }],
            observacion: `Aplicación de nota ${nota.codigo} desde Contabilidad. Usuario autorizó: ${usuario}.`,
            historial: null, avisar_auditoria: false, caja_id: cajaId, user_id: usuarioCaja,
            contexto_contabilidad: { clave: JSON.stringify([usuario, slug, body.firma]), firma: body.firma },
        });
    }
}
