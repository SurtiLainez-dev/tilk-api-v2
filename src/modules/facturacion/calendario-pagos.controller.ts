import { Body, Controller, Get, Header, Module, Param, Post, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { CalendarioPagosService } from './calendario-pagos.service.js';

@Controller('facturacion/ventas/:slug/calendario-pagos')
export class CalendarioPagosController {
    constructor(private readonly servicio: CalendarioPagosService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    consultar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        return this.servicio.consultar(req.user.id, slug);
    }

    @Post(':pago')
    ajustar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string,
        @Param('pago') pago: string, @Body() body: Record<string, unknown>) {
        return this.servicio.ajustar(req.user.id, slug, pago, body);
    }
}

@Module({ controllers: [CalendarioPagosController], providers: [CalendarioPagosService] })
export class CalendarioPagosModule {}
