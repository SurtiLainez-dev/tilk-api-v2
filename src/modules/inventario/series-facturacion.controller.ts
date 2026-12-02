import { Body, Controller, Get, Param, Patch, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { SeriesFacturacionService } from './series-facturacion.service.js';

@Controller('facturacion/inventario/series')
export class SeriesFacturacionController {
    constructor(private readonly series: SeriesFacturacionService, private readonly permisos: PermisosService) {}

    @Get()
    async listar(@Req() req: AuthenticatedRequest, @Query() filtros: Record<string, unknown>) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'facturacion');
        return this.series.listar(filtros);
    }

    @Get('filtros')
    async filtros(@Req() req: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'facturacion');
        return this.series.filtros();
    }

    @Get(':id')
    async detalle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'facturacion');
        return this.series.detalle(id);
    }

    @Patch(':id/serie-fabricante')
    async corregir(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() datos: Record<string, unknown>) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'facturacion');
        return this.series.corregir(id, datos?.serie_fabricante, datos?.serie_anterior);
    }
}
