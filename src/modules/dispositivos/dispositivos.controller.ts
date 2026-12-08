import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { CertificadosDispositivoService } from './certificados-dispositivo.service.js';
import { DispositivosService, respuestaDispositivo } from './dispositivos.service.js';

@Controller('dispositivos')
export class DispositivosController {
    constructor(private readonly equipos: DispositivosService, private readonly certificados: CertificadosDispositivoService) {}

    private contexto(req: Request) {
        return { ip: req.ip, navegador: req.headers['user-agent'] };
    }

    private async admin(req: AuthenticatedRequest) {
        await this.equipos.administrador(req.user.id);
        return { id: req.user.id, ...this.contexto(req) };
    }

    @Public()
    @Get('acceso')
    @HttpCode(204)
    @Header('Cache-Control', 'no-store')
    async acceso(
        @Headers('x-tilk-acceso-proxy') clave: string | undefined,
        @Headers('x-tilk-cert-verificado') verificacion: string | undefined,
        @Headers('x-tilk-cert-cliente') pem: string | undefined,
    ) {
        await this.certificados.verificarAcceso(clave, verificacion, pem);
    }

    @Get()
    async listar(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
        await this.admin(req);
        return this.equipos.listar(query);
    }

    @Post()
    async crear(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
        return this.equipos.guardar(body, await this.admin(req));
    }

    @Get('usuarios')
    async usuarios(@Req() req: AuthenticatedRequest, @Query('buscar') buscar: string) {
        await this.admin(req);
        return respuestaDispositivo(await this.equipos.buscarUsuarios(buscar));
    }

    @Get('solicitudes')
    async solicitudes(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
        await this.admin(req);
        return this.equipos.solicitudes(query);
    }

    @Post('solicitudes')
    solicitar(@Req() req: AuthenticatedRequest, @Body('dispositivo_uuid', ParseUUIDPipe) uuid: string, @Body('motivo') motivo: unknown) {
        return this.equipos.solicitar(uuid, motivo, { id: req.user.id, ...this.contexto(req) });
    }

    @Put('solicitudes/:uuid/resolver')
    async resolver(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() body: Record<string, unknown>) {
        return this.equipos.resolver(uuid, body, await this.admin(req));
    }

    @Public()
    @Get('inscripciones/:token')
    @Header('Cache-Control', 'no-store')
    validar(@Param('token') token: string) {
        return this.certificados.validar(token);
    }

    @Public()
    @Post('inscripciones/:token/emitir')
    @Header('Cache-Control', 'no-store')
    emitir(@Req() req: Request, @Param('token') token: string, @Body('csr_pem') csr: unknown) {
        return this.certificados.emitir(token, csr, this.contexto(req));
    }

    @Get(':uuid')
    async detalle(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string) {
        await this.admin(req);
        return this.equipos.detalle(uuid);
    }

    @Put(':uuid')
    async editar(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() body: Record<string, unknown>) {
        return this.equipos.guardar(body, await this.admin(req), uuid, true);
    }

    @Put(':uuid/estado')
    async estado(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() body: Record<string, unknown>) {
        return this.equipos.estado(uuid, body, await this.admin(req));
    }

    @Put(':uuid/usuarios')
    async usuario(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() body: Record<string, unknown>) {
        return this.equipos.usuario(uuid, body, await this.admin(req));
    }

    @Post(':uuid/inscripciones')
    @Header('Cache-Control', 'no-store')
    async enlace(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string) {
        return this.certificados.enlace(uuid, await this.admin(req));
    }

    @Get(':uuid/certificados')
    async listarCertificados(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string) {
        await this.admin(req);
        return this.certificados.certificados(uuid);
    }

    @Post(':uuid/certificados/emitir')
    async emitirAdmin(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body('csr_pem') csr: unknown) {
        return this.certificados.emitirAdmin(uuid, csr, await this.admin(req));
    }

    @Get(':uuid/certificados/:certificado')
    async certificado(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string,
        @Param('certificado', ParseUUIDPipe) certificado: string) {
        await this.admin(req);
        return respuestaDispositivo(await this.certificados.certificado(uuid, certificado));
    }

    @Get(':uuid/certificados/:certificado/descargar')
    @Header('Content-Type','application/x-pem-file')
    @Header('Cache-Control','no-store')
    async descargar(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string,
        @Param('certificado', ParseUUIDPipe) certificado: string) {
        await this.admin(req);
        return (await this.certificados.certificado(uuid, certificado, true)).certificado_pem;
    }

    @Put(':uuid/certificados/:certificado/revocar')
    async revocar(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string,
        @Param('certificado', ParseUUIDPipe) certificado: string, @Body('motivo') motivo: unknown) {
        return this.certificados.revocar(uuid, certificado, motivo, await this.admin(req));
    }
}
