
import {
    Controller,
    Body,
    Post,
    Get,
    Headers,
    Param,
    Req,
    UnauthorizedException,
    BadRequestException,
    NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InventarioStockService } from './inventario-stock.service.js';
import { CajaVentaContadoService } from '../caja/venta-contado/caja-venta-contado.service.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { ConfiguracionPreciosService } from './precios/configuracion-precios.service.js';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';

interface SolicitudAutenticada {
    user?: { id?: string | number };
}

@Controller('inventario')
export class InventarioController {
    constructor(
        private readonly stockService: InventarioStockService,
        private readonly cajaVentaContado: CajaVentaContadoService,
        private readonly dataSource: DataSource,
        private readonly configuracionPrecios: ConfiguracionPreciosService,
        private readonly permisos: PermisosService,
    ) {}

    @Get('configuracion-precios/:codigo')
    async consultarConfiguracion(@Param('codigo') codigo: string, @Req() request: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        return this.configuracionPrecios.consultar(codigo);
    }

    @Post('configuracion-precios/:codigo')
    async guardarConfiguracion(@Param('codigo') codigo: string, @Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'contabilidad');
        return this.configuracionPrecios.guardar(codigo, body, String(request.user.id));
    }

    @Get('stock')
    async obtenerStock(
        @Req() request: SolicitudAutenticada,
        @Headers('x-caja-token') token: string,
    ) {
        if (!request.user?.id) throw new UnauthorizedException('Usuario no autenticado.');

        const contexto = await this.cajaVentaContado.obtenerContexto(token, String(request.user.id));
        return this.stockService.consultarPorSucursal(contexto.sucursalId);
    }

    @Get('stock_x_sucursal/:sucursalId')
    async obtenerStockPorSucursal(
        @Req() request: SolicitudAutenticada,
        @Param('sucursalId') sucursalId: string,
    ) {
        if (!request.user?.id) throw new UnauthorizedException('Usuario no autenticado.');

        if (!sucursalId?.trim() || !/^\d+$/.test(sucursalId) || Number(sucursalId) <= 0) {
            throw new BadRequestException('Se requiere un ID válido de sucursal.');
        }

        const filas: Array<{ id: string | number }> = await this.dataSource.query(
            'SELECT id FROM sucursals WHERE id = ? LIMIT 1',
            [sucursalId],
        );

        if (!filas.length) throw new NotFoundException('Sucursal no encontrada.');

        return this.stockService.consultarPorSucursal(String(filas[0].id));
    }
}
