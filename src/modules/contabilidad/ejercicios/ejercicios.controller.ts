import { Body, Controller, Get, Post, Req, ValidationPipe } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { EjerciciosService } from './ejercicios.service.js';

class CrearEjercicioDto {
    @IsInt()
    @Min(1000)
    @Max(9999)
    ejercicio!: number;
}

@Controller('contabilidad/ejercicios')
export class EjerciciosController {
    constructor(private readonly ejercicios: EjerciciosService) {}

    @Get()
    listar(@Req() request: AuthenticatedRequest) {
        return this.ejercicios.listar(String(request.user.id));
    }

    @Post()
    crear(
        @Req() request: AuthenticatedRequest,
        @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
        dto: CrearEjercicioDto,
    ) {
        return this.ejercicios.crear(String(request.user.id), dto.ejercicio);
    }
}
