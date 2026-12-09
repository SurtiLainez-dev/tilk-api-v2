import { Body, Controller, Get, Header, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { CobrosService } from './cobros.service.js';

@Controller('cobros')
export class CobrosController {
    constructor(private readonly cobros: CobrosService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    catalogo(@Req() req: AuthenticatedRequest) {
        return this.cobros.catalogo(req.user.id);
    }

    @Put('segmentos/:id')
    segmento(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        return this.cobros.guardarSegmento(req.user.id, id, body);
    }

    @Post('portafolios')
    crear(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
        return this.cobros.guardarPortafolio(req.user.id, null, body);
    }

    @Put('portafolios/:id')
    actualizar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        return this.cobros.guardarPortafolio(req.user.id, id, body);
    }

    @Get('portafolios/:id')
    @Header('Cache-Control', 'no-store')
    tablero(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.cobros.tablero(req.user.id, id);
    }

    @Get('portafolios/:id/cuentas')
    @Header('Cache-Control', 'no-store')
    cuentas(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('columna') columna: string, @Query('pagina') pagina?: string) {
        return this.cobros.cuentas(req.user.id, id, columna, pagina);
    }

    @Get('cuentas/:id')
    @Header('Cache-Control', 'no-store')
    cuenta(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.cobros.detalle(req.user.id, id);
    }

    @Post('cuentas/:id/gestiones')
    gestion(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        return this.cobros.gestion(req.user.id, id, body);
    }

    @Post('cuentas/:id/whatsapp')
    whatsapp(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        return this.cobros.whatsapp(req.user.id, id, body);
    }
}
