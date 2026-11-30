import { BadRequestException, Body, Controller, Get, Header, Param, Post, Req } from '@nestjs/common';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { UsuariosPasswordService } from './usuarios-password.service.js';

class EnlacePasswordDto {
    @Matches(/^[A-Za-z0-9_-]{43}$/)
    token!: string;
}

class NuevaPasswordDto extends EnlacePasswordDto {
    @IsString()
    @MinLength(12)
    @MaxLength(72)
    password!: string;
}

class VincularCloudronDto {
    @IsEmail()
    @MaxLength(50)
    email!: string;

    @Matches(/^[A-Za-z0-9_-]{1,128}$/)
    cloudron_user_id!: string;
}

@Controller('usuarios/password')
export class UsuariosPasswordController {
    constructor(private readonly passwords: UsuariosPasswordService) {}

    @Get('cloudron/:id')
    @Header('Cache-Control', 'no-store')
    async consultarVinculacion(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
        this.validarId(id);
        return { data: await this.passwords.consultarVinculacion(String(request.user.id), id) };
    }

    @Post('cloudron/:id')
    @Header('Cache-Control', 'no-store')
    async vincular(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() payload: VincularCloudronDto) {
        this.validarId(id);
        return { data: await this.passwords.vincular(String(request.user.id), id, payload.email, payload.cloudron_user_id) };
    }

    @Post('enlace/:id')
    @Header('Cache-Control', 'no-store')
    async emitir(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
        this.validarId(id);
        return { success: true, message: 'Enlace de restablecimiento generado.', data: await this.passwords.emitir(String(request.user.id), id) };
    }

    @Public()
    @Post('consultar')
    @Header('Cache-Control', 'no-store')
    async consultar(@Body() payload: EnlacePasswordDto) {
        return { data: await this.passwords.consultar(payload.token) };
    }

    @Public()
    @Post('completar')
    @Header('Cache-Control', 'no-store')
    async completar(@Body() payload: NuevaPasswordDto) {
        await this.passwords.completar(payload.token, payload.password);
        return { success: true };
    }

    private validarId(id: string) {
        if (!/^[1-9]\d{0,19}$/.test(id)) throw new BadRequestException('Usuario inválido.');
    }
}
