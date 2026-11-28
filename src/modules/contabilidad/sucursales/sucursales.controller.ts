import {
    Body, Controller, Get, Param, Patch, Post, Req, UsePipes, ValidationPipe,
} from '@nestjs/common';
import { IsEmail, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { SucursalesContablesService } from './sucursales.service.js';

export class EditarSucursalDto {
    @IsString() @Matches(/\S/) @MaxLength(50)
    nombre!: string;

    @IsString() @Matches(/\S/) @MaxLength(5)
    abreviatura!: string;

    @IsString() @Matches(/\S/) @MaxLength(400)
    direccion_completa!: string;

    @IsOptional() @IsEmail() @MaxLength(50)
    email?: string | null;

    @IsOptional() @IsString() @MaxLength(8)
    telefono?: string | null;
}

class ConfirmarConfiguracionDto {
    @Matches(/^[a-f0-9]{64}$/)
    revision!: string;
}

@Controller('contabilidad/sucursales')
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class SucursalesContablesController {
    constructor(private readonly sucursales: SucursalesContablesService) {}

    @Get()
    listar(@Req() req: AuthenticatedRequest) {
        return this.sucursales.listar(String(req.user.id));
    }

    @Get(':id')
    detalle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.sucursales.detalle(String(req.user.id), id);
    }

    @Patch(':id')
    editar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: EditarSucursalDto) {
        return this.sucursales.editar(String(req.user.id), id, dto);
    }

    @Get(':id/configuracion-contable')
    previsualizar(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.sucursales.previsualizar(String(req.user.id), id);
    }

    @Post(':id/configuracion-contable')
    configurar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: ConfirmarConfiguracionDto) {
        return this.sucursales.configurar(String(req.user.id), id, dto.revision);
    }
}
