import { FileInterceptor } from '@nestjs/platform-express';
import { SpacesModule } from '../spaces/spaces.module.js';
import { Body, Controller, ForbiddenException, Get, Header, Module, Param, Post, Put, Query, Req, ServiceUnavailableException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { TkRecordatoriosService } from './tk-recordatorios.service.js';
import { TkContenidoService } from './tk-contenido.service.js';
import { TkTicketsService } from './tk-tickets.service.js';

@Controller('tk')
class TkController {
    constructor(private readonly tickets: TkTicketsService, private readonly recordatorios: TkRecordatoriosService, private readonly contenido: TkContenidoService) {}

    @Get('permisos')
    @Header('Cache-Control', 'no-store')
    permisos(@Req() req: AuthenticatedRequest) {
        return this.contenido.permisos(req.user.id);
    }

    @Get('contenido/:tipo')
    @Header('Cache-Control', 'no-store')
    publicaciones(@Req() req: AuthenticatedRequest, @Param('tipo') tipo: string, @Query('antes') antes?: string,
        @Query('q') q?: string) {
        return this.contenido.listar(req.user.id, tipo, antes, q);
    }

    @Post('contenido/:tipo')
    publicar(@Req() req: AuthenticatedRequest, @Param('tipo') tipo: string, @Body() body: Parameters<TkContenidoService['publicar']>[2]) {
        return this.contenido.publicar(req.user.id, tipo, body);
    }

    @Get('contenido/:tipo/:id')
    @Header('Cache-Control', 'no-store')
    publicacion(@Req() req: AuthenticatedRequest, @Param('tipo') tipo: string, @Param('id') id: string, @Query('despues') despues?: string) {
        return this.contenido.detalle(req.user.id, tipo, id, despues);
    }

    @Get('directorio')
    @Header('Cache-Control', 'no-store')
    directorio(@Req() req: AuthenticatedRequest, @Query('q') q?: string, @Query('grupos') grupos?: string,
        @Query('tipo') tipo?: string, @Query('id') id?: string) {
        return this.contenido.directorio(req.user.id, q, grupos === '1', tipo && id ? { tipo,id } : undefined);
    }

    @Post('manuales/:id/paginas')
    agregarPaginas(@Req() req: AuthenticatedRequest, @Param('id') id: string,
        @Body() body: Parameters<TkContenidoService['agregarPaginas']>[2]) {
        return this.contenido.agregarPaginas(req.user.id, id, body);
    }

    @Post('contenido/:tipo/:id/respuestas')
    responder(@Req() req: AuthenticatedRequest, @Param('tipo') tipo: string, @Param('id') id: string,
        @Body() body: Parameters<TkContenidoService['responder']>[3]) {
        return this.contenido.responder(req.user.id, tipo, id, body);
    }

    @Post('archivos')
    @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 8_000_000, files: 1, fields: 0 } }))
    subir(@Req() req: AuthenticatedRequest, @UploadedFile() archivo?: {buffer: Buffer; size: number; originalname: string}) {
        return this.contenido.subir(req.user.id, archivo);
    }

    @Get('archivos/:id')
    @Header('Cache-Control', 'no-store')
    archivo(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.contenido.abrirArchivo(req.user.id, id);
    }

    @Post('broadcasting/auth')
    autorizar(@Req() req: AuthenticatedRequest, @Body() body: { socket_id?: unknown; channel_name?: unknown }) {
        const canal = `private-private-user.${req.user.id}`;
        if (body?.channel_name !== canal || typeof body.socket_id !== 'string' || !/^\d{1,20}\.\d{1,20}$/.test(body.socket_id)) {
            throw new ForbiddenException('Canal privado no autorizado.');
        }
        const { PUSHER_APP_KEY, PUSHER_APP_SECRET } = process.env;
        if (!PUSHER_APP_KEY || !PUSHER_APP_SECRET) throw new ServiceUnavailableException('Pusher no está configurado.');
        const firma = createHmac('sha256', PUSHER_APP_SECRET).update(`${body.socket_id}:${canal}`).digest('hex');
        return { auth: `${PUSHER_APP_KEY}:${firma}` };
    }

    @Post('task/reminder')
    crearRecordatorio(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
        return this.recordatorios.crear(req.user.id, body);
    }

    @Put('task/:uuid/recurrence')
    programarTarea(@Req() req: AuthenticatedRequest, @Param('uuid') uuid: string, @Body() body: Record<string, unknown>) {
        return this.recordatorios.programarTarea(req.user.id, uuid, body);
    }

    @Get('tickets')
    @Header('Cache-Control', 'no-store')
    bandeja(@Req() req: AuthenticatedRequest) {
        return this.tickets.bandeja(req.user.id);
    }

    @Get('tickets/catalogos')
    @Header('Cache-Control', 'no-store')
    catalogos(@Req() req: AuthenticatedRequest, @Query('ticket') ticket?: string) {
        return this.tickets.catalogos(req.user.id, ticket);
    }

    @Get('tickets/:id')
    @Header('Cache-Control', 'no-store')
    detalle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.tickets.detalle(req.user.id, id);
    }

    @Post('tickets')
    crear(@Req() req: AuthenticatedRequest, @Body() body: Parameters<TkTicketsService['crear']>[1]) {
        return this.tickets.crear(req.user.id, body ?? {});
    }

    @Get('tickets/:id/comentarios')
    @Header('Cache-Control', 'no-store')
    comentariosTicket(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.tickets.comentarios(req.user.id, id);
    }

    @Post('tickets/:id/comentarios')
    comentarTicket(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Parameters<TkTicketsService['comentar']>[2]) {
        return this.tickets.comentar(req.user.id, id, body);
    }

    @Put('tickets/:id/etiquetas')
    etiquetasTicket(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { etiquetas?: unknown }) {
        return this.tickets.etiquetas(req.user.id, id, body?.etiquetas);
    }

    @Get('tickets/:id/documentos')
    @Header('Cache-Control', 'no-store')
    documentosTicket(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        return this.tickets.documentos(req.user.id, id);
    }

    @Post('tickets/:id/documentos')
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10_000_000, files: 1, fields: 1 } }))
    adjuntarTicket(@Req() req: AuthenticatedRequest, @Param('id') id: string,
        @UploadedFile() archivo?: { originalname: string; buffer: Buffer }, @Body('detalle') detalle?: string) {
        return this.tickets.adjuntar(req.user.id, id, archivo, detalle);
    }

    @Post('tickets/:id/tomar')
    tomar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Parameters<TkTicketsService['tomar']>[2]) {
        return this.tickets.tomar(req.user.id, id, body ?? {});
    }

    @Post('tickets/:id/decision')
    decidir(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { accion: string; comentario?: unknown }) {
        return this.tickets.resolver(req.user.id, id, body?.accion, body?.comentario);
    }

    @Put('agentes-tickets/:id')
    agente(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Parameters<TkTicketsService['guardarAgente']>[2]) {
        return this.tickets.guardarAgente(req.user.id, id, body ?? {});
    }
}

@Module({ imports: [SpacesModule], controllers: [TkController], providers: [TkTicketsService, TkRecordatoriosService, TkContenidoService] })
export class TkModule {}
