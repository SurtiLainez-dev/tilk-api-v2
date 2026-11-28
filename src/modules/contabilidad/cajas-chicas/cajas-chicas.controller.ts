import { Body, Controller, Get, Param, Post, Query, Req, UsePipes, ValidationPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { CajasChicasConsultaService } from './cajas-chicas.service.js';
import { FondeoCajaChicaService } from './fondeo.service.js';
import { FondearCajaChicaDto, RevertirFondeoDto } from './fondeo.dto.js';

export class HistorialCajaChicaDto {
    @IsOptional()
    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    desde?: string;

    @IsOptional()
    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    hasta?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(10000)
    pagina?: number;
}

@Controller('contabilidad/cajas-chicas')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
export class CajasChicasConsultaController {
    constructor(private readonly cajas: CajasChicasConsultaService, private readonly fondeo: FondeoCajaChicaService) {}

    @Get()
    listar(@Req() request: AuthenticatedRequest) {
        return this.cajas.listar(String(request.user.id));
    }

    @Get(':slug')
    detalle(@Req() request: AuthenticatedRequest, @Param('slug') slug: string) {
        return this.cajas.detalle(String(request.user.id), slug);
    }

    @Get(':slug/historial')
    historial(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Query() filtro: HistorialCajaChicaDto) {
        return this.cajas.historial(String(request.user.id), slug, filtro);
    }

    @Get(':slug/cajas-origen')
    origenes(@Req() request: AuthenticatedRequest, @Param('slug') slug: string) {
        return this.fondeo.origenes(String(request.user.id), slug);
    }

    @Post(':slug/fondeo')
    registrarFondeo(@Req() request: AuthenticatedRequest, @Param('slug') slug: string,
        @Body() dto: FondearCajaChicaDto) {
        return this.fondeo.registrar(String(request.user.id), slug, dto);
    }

    @Post(':slug/fondeo/:id/reversion')
    revertirFondeo(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string,
        @Body() dto: RevertirFondeoDto) {
        return this.fondeo.revertir(String(request.user.id), slug, id, dto.motivo);
    }

    @Post(':slug/gastos/:id/reversion')
    revertirGasto(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string,
        @Body() dto: RevertirFondeoDto) {
        return this.fondeo.revertirGasto(String(request.user.id), slug, id, dto.motivo);
    }
}
