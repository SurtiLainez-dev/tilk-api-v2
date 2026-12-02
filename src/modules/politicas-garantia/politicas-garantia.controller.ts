import { Body, Controller, Get, Param, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { PoliticasGarantiaService } from './politicas-garantia.service.js';

@Controller('sac/politicas-garantia')
export class PoliticasGarantiaController {
    constructor(private readonly service: PoliticasGarantiaService, private readonly permisos: PermisosService) {}

    private acceso(req: AuthenticatedRequest) { return this.permisos.verificarAccesoModulo(req.user.id, 'sac'); }

    @Get()
    async listado(@Req() req: AuthenticatedRequest, @Query('buscar') buscar?: string) {
        await this.acceso(req); return this.service.listar(buscar);
    }

    @Get('proveedores')
    async proveedores(@Req() req: AuthenticatedRequest, @Query('buscar') buscar?: string) {
        await this.acceso(req); return this.service.proveedores(buscar);
    }

    @Get('proveedores/:id/opciones')
    async opciones(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('buscar') buscar?: string) {
        await this.acceso(req); return this.service.opciones(id, buscar);
    }

    @Get('ventas/:referencia')
    async venta(@Req() req: AuthenticatedRequest, @Param('referencia') ref: string) {
        await this.acceso(req); return this.service.venta(ref);
    }

    @Get('fichas/:folio')
    async ficha(@Req() req: AuthenticatedRequest, @Param('folio') folio: string) {
        await this.acceso(req); return this.service.venta(folio, true);
    }

    @Get('lineas/:id/facturas')
    async facturas(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query('buscar') buscar?: string) {
        await this.acceso(req); return this.service.facturas(id, buscar);
    }

    @Get('lineas/:id/constancia')
    async constancia(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.acceso(req); return this.service.constancia(id);
    }

    @Post('lineas/:id/constancia')
    async emitir(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body('factura_proveedor_id') factura: unknown) {
        await this.acceso(req); return this.service.emitir(id, factura, String(req.user.id));
    }

    @Post('lineas/:id/constancia-firmada')
    @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 1, fieldSize: 20 } }))
    async firmada(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body('fecha') fecha: unknown, @UploadedFile() archivo?: Express.Multer.File) {
        await this.acceso(req); return this.service.firmada(id, fecha, archivo);
    }

    @Post('imagenes')
    @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 4 * 1024 * 1024, files: 1 } }))
    async imagen(@Req() req: AuthenticatedRequest, @UploadedFile() archivo?: Express.Multer.File) {
        await this.acceso(req); return this.service.imagen(archivo);
    }

    @Get(':id')
    async detalle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.acceso(req); return this.service.detalle(id);
    }

    @Post()
    async crear(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
        await this.acceso(req); return this.service.guardar(String(req.user.id), body ?? {});
    }

    @Post(':id')
    async actualizar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        await this.acceso(req); return this.service.guardar(String(req.user.id), body ?? {}, id);
    }
}
