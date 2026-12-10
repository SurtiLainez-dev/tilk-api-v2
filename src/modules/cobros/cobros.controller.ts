import { Body, Controller, Get, Header, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { CobrosService } from './cobros.service.js';

@Controller('cobros')
export class CobrosController {
    constructor(private readonly cobros: CobrosService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    catalogo(@Req() req: AuthenticatedRequest, @Query('vista') vista?: string) {
        return this.cobros.catalogo(req.user.id, vista === 'admin');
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
    tablero(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('vista') vista?: string) {
        return this.cobros.tablero(req.user.id, id, vista === 'admin');
    }

    @Get('portafolios/:id/cuentas')
    @Header('Cache-Control', 'no-store')
    cuentas(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('columna') columna: string, @Query('pagina') pagina?: string, @Query('vista') vista?: string) {
        return this.cobros.cuentas(req.user.id, id, columna, pagina, vista === 'admin');
    }

    @Get('portafolios/:id/diagnostico')
    diagnostico(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('vista') vista?: string) {
        return this.cobros.diagnostico(req.user.id, id, vista === 'admin');
    }

    @Get('portafolios/:id/ciclos')
    ciclos(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('vista') vista?: string) {
        return this.cobros.ciclos(req.user.id, id, vista === 'admin');
    }

    @Get('portafolios/:id/ciclos/previa')
    previa(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('fin') fin: string) {
        return this.cobros.previsualizarCiclo(req.user.id, id, fin);
    }

    @Post('portafolios/:id/ciclos')
    abrirCiclo(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() datos: Record<string, unknown>) {
        return this.cobros.abrirCiclo(req.user.id, id, datos);
    }

    @Post('portafolios/:id/ciclos/cierre')
    cerrarCiclo(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.cobros.cerrarCiclo(req.user.id, id);
    }

    @Get('cuentas/:id')
    @Header('Cache-Control', 'no-store')
    cuenta(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('vista') vista?: string) {
        return this.cobros.detalle(req.user.id, id, vista === 'admin');
    }

    @Get('cuentas/:id/gestiones')
    @Header('Cache-Control', 'no-store')
    historial(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('antes') antes?: string, @Query('vista') vista?: string) {
        return this.cobros.historial(req.user.id, id, antes, vista === 'admin');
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
