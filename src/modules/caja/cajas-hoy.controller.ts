import { BadRequestException, Controller, Get, Header, Param, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { CajaConsultaService } from './caja-consulta.service.js';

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

    @Get(':slug')
    @Header('Cache-Control', 'private, no-store')
    async historial(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Query('fecha') fecha?: string) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        if (fecha !== undefined && typeof fecha !== 'string') throw new BadRequestException('La fecha debe ser una sola.');
        const detalle = await this.cajas.consultarPorSlug(slug, fecha);
        const historial = detalle.historial.map(movimiento => {
            const { tipo_documento, documento, referencia } = movimiento;
            let pdf: string | null = null;
            if ((tipo_documento === 2 || tipo_documento === 5) && documento.recibo?.codigo) {
                pdf = `/documentos/recibo/${encodeURIComponent(documento.recibo.codigo)}/pdf`;
            } else if (tipo_documento === 1 && documento.factura?.contador) {
                const contador = String(documento.factura.contador);
                const codigo = contador.includes('-') ? contador : referencia || contador;
                pdf = `/documentos/factura/${encodeURIComponent(codigo)}/pdf`;
            } else if (tipo_documento === 7) {
                pdf = `/documentos/cierre-caja/${encodeURIComponent(detalle.caja.slug)}/${detalle.consulta.fecha}/pdf`;
            }
            return {
                id: String(movimiento.id), created_at: movimiento.created_at, referencia,
                descripcion_tipo: movimiento.descripcion_tipo, efecto: movimiento.efecto,
                total: movimiento.total, forma_pago: movimiento.forma_pago.nombre, pdf,
            };
        });
        return { resumen: detalle.resumen, historial };
    }
}
