import { Body, Controller, Get, Param, Patch, Post, Req, UsePipes, ValidationPipe } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { CrearMaestraGastoDto, CrearTipoGastoDto, DatosTipoGastoDto, EditarTipoGastoDto } from './tipos-gastos.dto.js';
import { TiposGastosService } from './tipos-gastos.service.js';

@Controller('contabilidad/tipos-gastos')
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class TiposGastosController {
    constructor(private readonly tipos: TiposGastosService) {}

    @Get()
    listar(@Req() req: AuthenticatedRequest) {
        return this.tipos.listar(String(req.user.id));
    }

    @Get('opciones')
    opciones(@Req() req: AuthenticatedRequest) {
        return this.tipos.opciones(String(req.user.id));
    }

    @Get('sucursales/:id/cuentas')
    cuentas(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.tipos.cuentas(String(req.user.id), id);
    }

    @Post('maestras')
    crearMaestra(@Req() req: AuthenticatedRequest, @Body() dto: CrearMaestraGastoDto) {
        return this.tipos.crearMaestra(String(req.user.id), dto);
    }

    @Patch('subcuentas/:id')
    editarSubcuenta(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: DatosTipoGastoDto) {
        return this.tipos.editarSubcuenta(String(req.user.id), id, dto);
    }

    @Patch('maestras/:id')
    editarMaestra(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: DatosTipoGastoDto) {
        return this.tipos.editarMaestra(String(req.user.id), id, dto);
    }

    @Post()
    crear(@Req() req: AuthenticatedRequest, @Body() dto: CrearTipoGastoDto) {
        return this.tipos.crear(String(req.user.id), dto);
    }

    @Patch(':id')
    editar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: EditarTipoGastoDto) {
        return this.tipos.editar(String(req.user.id), id, dto);
    }
}
