import { Body, Controller, Get, Header, Param, Post, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { TraspasosService } from './traspasos.service.js';

@Controller('sac/traspasos')
export class TraspasosController {
    constructor(private readonly service: TraspasosService, private readonly permisos: PermisosService) {}
    private acceso(req: AuthenticatedRequest) { return this.permisos.verificarAccesoModulo(req.user.id, 'sac'); }

    @Get()
    @Header('Cache-Control', 'private, no-store')
    async listar(@Req() req: AuthenticatedRequest) {
        await this.acceso(req);
        return this.service.listar();
    }

    @Get('lotes')
    @Header('Cache-Control', 'private, no-store')
    async lotes(@Req() req: AuthenticatedRequest) {
        await this.acceso(req);
        return this.service.lotes();
    }

    @Get('lotes/:id')
    @Header('Cache-Control', 'private, no-store')
    async lote(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.acceso(req);
        return this.service.lote(id);
    }

    @Get('expedientes/:uuid')
    @Header('Cache-Control', 'private, no-store')
    async detalle(@Req() req: AuthenticatedRequest, @Param('uuid') uuid: string) {
        await this.acceso(req);
        return this.service.detalle(uuid);
    }

    @Post('lotes')
    async crear(@Req() req: AuthenticatedRequest, @Body() datos: Record<string, unknown>) {
        await this.acceso(req);
        return this.service.crear(datos);
    }

    @Post('lotes/:id/avance')
    async avanzar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() datos: Record<string, unknown>) {
        await this.acceso(req);
        return this.service.avanzarLote(id, datos, req.user);
    }

    @Post('estado')
    async cambiar(@Req() req: AuthenticatedRequest, @Body() datos: Record<string, unknown>) {
        await this.acceso(req);
        return this.service.cambiar(datos, req.user);
    }

    @Post('direccion')
    async direccion(@Req() req: AuthenticatedRequest, @Body() datos: Record<string, unknown>) {
        await this.acceso(req);
        return this.service.direccion(datos);
    }
}
