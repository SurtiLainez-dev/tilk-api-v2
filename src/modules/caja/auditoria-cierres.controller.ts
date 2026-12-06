import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { ComentarioAuditoriaDto, RevisarMovimientosDto } from './auditoria-cierres.dto.js';
import { AuditoriaCierresService } from './auditoria-cierres.service.js';

@Controller('auditoria/cajas/generales')
export class AuditoriaCierresController {
    constructor(private readonly servicio: AuditoriaCierresService, private readonly permisos: PermisosService) {}

    private async autorizar(request: AuthenticatedRequest, ...ids: string[]) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'auditoria');
        if (ids.some(id => !/^[1-9][0-9]{0,19}$/.test(id))) throw new BadRequestException('Identificador inválido.');
        return String(request.user.id);
    }

    @Get()
    async listar(@Req() request: AuthenticatedRequest) {
        await this.autorizar(request);
        return this.servicio.listar();
    }

    @Get('revisados')
    async revisados(@Req() request: AuthenticatedRequest, @Query('fecha') fecha: string) {
        await this.autorizar(request);
        return this.servicio.listarRevisados(fecha);
    }

    @Get(':id')
    async detalle(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
        await this.autorizar(request, id);
        return this.servicio.detalle(id);
    }

    @Get(':id/documento')
    async documento(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
        await this.autorizar(request, id);
        return this.servicio.documento(id);
    }

    @Get(':id/movimientos/:movimientoId/documento')
    async documentoMovimiento(@Req() request: AuthenticatedRequest, @Param('id') id: string,
        @Param('movimientoId') movimientoId: string, @Query('tipo') tipo?: string) {
        await this.autorizar(request, id, movimientoId);
        return this.servicio.documento(id, movimientoId, tipo === 'factura');
    }

    @Post(':id/comentarios')
    async comentar(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() dto: ComentarioAuditoriaDto) {
        return this.servicio.comentar(id, await this.autorizar(request, id), dto.comentario);
    }

    @Post(':id/movimientos')
    async revisar(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() dto: RevisarMovimientosDto) {
        return this.servicio.revisar(id, await this.autorizar(request, id), dto);
    }

    @Post(':id/finalizar')
    async finalizar(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() dto: ComentarioAuditoriaDto) {
        return this.servicio.finalizar(id, await this.autorizar(request, id), dto.comentario);
    }
}
