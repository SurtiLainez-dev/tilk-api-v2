import {
    Controller,
    Get,
    Param,
    Query,
    Req,
    Header,
    StreamableFile,
} from '@nestjs/common';

import {VentasService,} from './ventas.service.js';
import { GarantiaVentaService } from './garantia-venta.service.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';

@Controller('ventas')
export class VentasController {
    constructor(

        private readonly ventasService:
            VentasService,
        private readonly garantia: GarantiaVentaService,
        private readonly permisos: PermisosService,

    ) {}

    @Get(':slug/garantia/revision')
    @Header('Cache-Control', 'private, no-store')
    async revisarGarantia(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'tilk');
        return this.garantia.revisar(slug);
    }

    @Get(':slug/garantia/pdf')
    @Header('Cache-Control', 'private, no-store')
    async imprimirGarantia(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Query('aceptarPendientes') aceptar?: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'tilk');
        const pdf = await this.garantia.generar(slug, aceptar === '1');
        return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="certificado-garantia.pdf"' });
    }

    @Get('cliente/:clienteSlug/cuentas-activas')
    async obtenerCuentasActivas(

        @Param('clienteSlug')
            clienteSlug: string,

    ) {

        return this.ventasService
            .obtenerCuentasActivas(
                clienteSlug,
            );

    }

}
