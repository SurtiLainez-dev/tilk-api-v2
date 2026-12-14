import { BadRequestException, Body, Controller, Get, Header, Param, Patch, Query, Req, ValidationPipe } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { IsIn, Matches } from 'class-validator';
import { CajaConsultaService, esPagoEditableCajaHoy } from './caja-consulta.service.js';

class CambiarFormaDto {
    @IsIn(['3', '5', '11'])
    anterior!: string;

    @IsIn(['3', '5', '11'])
    destino!: string;

    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    fecha!: string;
}

@Controller('contabilidad/cajas-generales/hoy')
export class CajasHoyController {
    constructor(
        private readonly cajas: CajaConsultaService,
        private readonly permisos: PermisosService,
    ) {}

    @Get()
    @Header('Cache-Control', 'private, no-store')
    async listar(@Req() request: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        return this.cajas.consultarCajasHoy();
    }

    @Patch(':slug/movimientos/:id/forma-pago')
    async cambiarForma(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string,
        @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) datos: CambiarFormaDto) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        return this.cajas.cambiarFormaCajaHoy(slug, id, datos.anterior, datos.destino, datos.fecha, String(request.user.id));
    }

    @Get(':slug')
    @Header('Cache-Control', 'private, no-store')
    async historial(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Query('fecha') fecha?: string) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        if (fecha !== undefined && typeof fecha !== 'string') throw new BadRequestException('La fecha debe ser una sola.');
        const detalle = await this.cajas.consultarPorSlug(slug, fecha);
        const hoy = fechaHonduras().fecha;
        const esHoy = detalle.consulta.fecha === hoy;
        const historial = detalle.historial.map(movimiento => {
            const { tipo_documento, documento, referencia } = movimiento;
            let pdf: string | null = null;
            if ((tipo_documento === 2 || tipo_documento === 5) && documento.recibo?.codigo) {
                pdf = `/documentos/recibo/${encodeURIComponent(documento.recibo.codigo)}/pdf`;
            } else if (tipo_documento === 1 && documento.factura?.contador) {
                const contador = String(documento.factura.contador);
                const codigo = contador.includes('-') ? contador : referencia || contador;
                pdf = `/documentos/factura/${encodeURIComponent(codigo)}/pdf?factura_id=${encodeURIComponent(documento.factura.id)}`;
            } else if (tipo_documento === 7) {
                pdf = `/documentos/cierre-caja/${encodeURIComponent(detalle.caja.slug)}/${detalle.consulta.fecha}/pdf`;
            }
            return {
                id: String(movimiento.id), created_at: movimiento.created_at, referencia,
                descripcion_tipo: movimiento.descripcion_tipo, efecto: movimiento.efecto,
                total: movimiento.total, forma_pago: movimiento.forma_pago.nombre, pdf,
                forma_pago_id: movimiento.forma_pago.id,
                editable: esHoy && Number(detalle.caja.activa) === 1 &&
                    esPagoEditableCajaHoy(tipo_documento, movimiento.tipo, movimiento.total, movimiento.forma_pago.id),
            };
        });
        const formas = esHoy ? await this.cajas.formasCambioCajaHoy() : [];
        return { resumen: detalle.resumen, historial, formas, totales_por_forma: detalle.formas_pago };
    }
}
