import { Controller, Get, Header, Param, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { NotasCreditoProveedorService } from './notas-credito-proveedor.service.js';

@Controller('notas_credito_proveedor/v.2')
export class NotasCreditoProveedorController {
    constructor(private readonly notas: NotasCreditoProveedorService) {}

    @Get(':id/documento')
    @Header('Cache-Control', 'private, no-store')
    documento(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
        return this.notas.obtenerDocumento(String(request.user.id), id);
    }

    @Get('pendientes_aplicar')
    pendientes(@Req() request: AuthenticatedRequest) {
        return this.notas.listarPendientes(String(request.user.id));
    }
}
