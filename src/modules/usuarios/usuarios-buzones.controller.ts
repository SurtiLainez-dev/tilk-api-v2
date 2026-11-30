import { Body, Controller, Get, Header, Post, Req } from '@nestjs/common';
import { IsArray, IsEmail, IsInt, IsString, Matches, MaxLength, Min } from 'class-validator';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { UsuariosBuzonesService } from './usuarios-buzones.service.js';

export class CrearUsuarioBuzonDto {
    @IsInt()
    @Min(1)
    sucursal_id!: number;

    @IsInt()
    @Min(1)
    colaborador_id!: number;

    @IsString()
    @MaxLength(70)
    @Matches(/^@[a-z0-9]+(?:[._-][a-z0-9]+)*$/)
    usuario!: string;

    @IsEmail()
    @MaxLength(50)
    email!: string;

    @IsArray()
    @Matches(/^[1-9]\d{0,19}$/, { each: true })
    usuarios_activos!: string[];
}

@Controller('usuarios/buzones')
export class UsuariosBuzonesController {
    constructor(private readonly service: UsuariosBuzonesService) {}

    @Header('Cache-Control', 'no-store')
    @Get()
    async listar(@Req() request: AuthenticatedRequest) {
        return { data: await this.service.listar(String(request.user!.id)) };
    }

    @Header('Cache-Control', 'no-store')
    @Post()
    async crear(@Req() request: AuthenticatedRequest, @Body() payload: CrearUsuarioBuzonDto) {
        return { data: await this.service.crear(String(request.user!.id), payload) };
    }
}
