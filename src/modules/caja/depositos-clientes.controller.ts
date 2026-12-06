import { Body, Controller, Get, Headers, Param, Post, Query, Req, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { DocumentosMultipartService } from '../documentos/documentos-multipart.service.js';
import { CajaSesionService } from './caja-sesion.service.js';
import { DepositosClientesService } from './depositos-clientes.service.js';

@Controller()
export class DepositosClientesController {
    constructor(
        private readonly servicio: DepositosClientesService,
        private readonly caja: CajaSesionService,
        private readonly permisos: PermisosService,
        private readonly multipart: DocumentosMultipartService,
    ) {}

    @Post('caja/depositos-clientes')
    @UseInterceptors(FileInterceptor('comprobante', {
        storage: memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 6 },
    }))
    async registrar(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @UploadedFile() archivo?: Express.Multer.File) {
        if (!token?.trim()) throw new UnauthorizedException('Se requiere una sesión de caja válida.');
        const usuario = String(req.user.id);
        const sesion = await this.caja.validarSesion(token.trim(), usuario);
        if (!sesion?.data?.caja_id) throw new UnauthorizedException('No se encontró una caja activa.');
        const pdf = this.multipart.procesarArchivo(archivo, {
            campoArchivo: 'comprobante', tipoPermitido: 'application/pdf', maxMB: 15,
        });
        return this.servicio.registrar(String(sesion.data.caja_id), usuario, req.body, pdf);
    }

    @Get('contabilidad/depositos-clientes')
    async listar(@Req() req: AuthenticatedRequest, @Query('cliente') cliente?: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.listar(cliente);
    }

    @Get('contabilidad/depositos-clientes/cuentas')
    async cuentas(@Req() req: AuthenticatedRequest) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.cuentas();
    }

    @Get('contabilidad/depositos-clientes/:id')
    async detalle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.detalle(id);
    }

    @Get('contabilidad/depositos-clientes/:id/comprobante')
    async comprobante(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.comprobante(id);
    }

    @Get('contabilidad/depositos-clientes/:id/ventas/:ventaId')
    async venta(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Param('ventaId') ventaId: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.detalleVenta(id, ventaId);
    }

    @Post('contabilidad/depositos-clientes/:id/validar')
    async validar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body('banco_id') banco: unknown) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.validar(id, banco, String(req.user.id));
    }

    @Post('contabilidad/depositos-clientes/:id/rechazar')
    async rechazar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body('motivo') motivo: unknown) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.rechazar(id, motivo, String(req.user.id));
    }

    @Post('contabilidad/depositos-clientes/:id/notas')
    async nota(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'contabilidad');
        return this.servicio.crearNota(id, body, String(req.user.id));
    }
}
