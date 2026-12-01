import { Controller, Get, Param, Post, Body, Headers, Req, BadRequestException, UnauthorizedException, UseInterceptors, UploadedFile, StreamableFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { plainToInstance } from 'class-transformer';
import { validateOrReject, ValidationError } from 'class-validator';

import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';

import { CajaAnticiposService } from './caja-anticipos.service.js';
import { CrearAnticipoDto } from './dto/crear-anticipo.dto.js';
import { DocumentosMultipartService } from '../../documentos/documentos-multipart.service.js';
import { CajaAnticiposPdfService } from '../../documentos/caja/caja-anticipos-pdf.service.js';
import { CajaSesionService } from '../caja-sesion.service.js';

@Controller('caja/anticipos')
export class CajaAnticiposController {

    constructor(
        private readonly anticiposService: CajaAnticiposService,
        private readonly documentos: DocumentosMultipartService,
        private readonly sesiones: CajaSesionService,
        private readonly pdf: CajaAnticiposPdfService,
    ) {}

    private async cajaActiva(req: AuthenticatedRequest, token: string) {
        if (!req.user?.id || !token?.trim()) throw new UnauthorizedException('Se requiere una sesión de caja válida.');
        const sesion = await this.sesiones.validarSesion(token.trim(), String(req.user.id));
        if (!sesion?.data?.caja_id) throw new UnauthorizedException('No hay una caja activa.');
        return String(sesion.data.caja_id);
    }

    @Get('pendientes')
    async listarPendientes(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string) {
        return this.anticiposService.listarPendientes(await this.cajaActiva(req, token));
    }

    @Get('pendientes/:slug')
    async detallePendiente(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string, @Param('slug') slug: string) {
        return this.anticiposService.detallePendiente(await this.cajaActiva(req, token), slug);
    }

    @Get('pendientes/:slug/adjunto')
    async adjuntoPendiente(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string, @Param('slug') slug: string) {
        return this.anticiposService.adjuntoPendiente(await this.cajaActiva(req, token), slug);
    }

    @Get('pendientes/:slug/recibo')
    async reciboPendiente(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string, @Param('slug') slug: string) {
        const codigo = await this.anticiposService.codigoReciboPendiente(await this.cajaActiva(req, token), slug);
        return new StreamableFile(await this.pdf.generar(codigo), { type: 'application/pdf', disposition: 'inline' });
    }

    // ==========================================
    // REGISTRAR ANTICIPO
    // ==========================================

    @Post('registrar')
    @UseInterceptors(
        FileInterceptor('archivo', {
            limits: {
                fileSize: 15 * 1024 * 1024,
                files: 1,
            },
        }),
    )
    async registrar(
        @Req() request: AuthenticatedRequest,
        @Headers('x-caja-token') token: string,
        @Body() body: unknown,
        @UploadedFile() archivo?: Express.Multer.File,
    ) {

        // 1. Validar usuario autenticado.

        if (!request.user?.id) {
            throw new UnauthorizedException('No se pudo identificar al usuario autenticado.');
        }

        const userId = String(request.user.id);

        // 2. Validar token de caja.

        if (typeof token !== 'string' || !token.trim()) {
            throw new UnauthorizedException('No se recibió el token de sesión de caja.');
        }

        // 3. Validar cuerpo de la petición.

        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw new BadRequestException('Los datos del anticipo no son válidos.');
        }

        const datos = { ...body } as Record<string, unknown>;

        // 4. Normalizar campos.

        if (typeof datos.monto === 'number') {
            datos.monto = String(datos.monto);
        }

        if (typeof datos.forma_pago_id === 'number') {
            datos.forma_pago_id = String(datos.forma_pago_id);
        }

        const dto = plainToInstance(CrearAnticipoDto, datos);

        // 5. Validar DTO.

        try {

            await validateOrReject(dto, {
                whitelist: true,
                forbidNonWhitelisted: true,
                forbidUnknownValues: true,
            });

        } catch (error) {

            if (Array.isArray(error)) {

                const mensajes = (error as ValidationError[]).flatMap(
                    registro => Object.values(registro.constraints ?? {}),
                );

                throw new BadRequestException(
                    mensajes.length ? mensajes : ['Los datos del anticipo no son válidos.'],
                );
            }

            throw error;
        }

        const pdf = archivo ? this.documentos.procesarArchivo(archivo, { campoArchivo: 'archivo' }) : undefined;
        return this.anticiposService.registrar(dto, token.trim(), userId, pdf);
    }
}
