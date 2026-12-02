import { Body, Controller, Get, Header, Param, Patch, Post, Query, Req, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { PublicacionesWebService } from './publicaciones-web.service.js';

type ArchivosBlog = { imagen_portada?: Express.Multer.File[]; archivos_blog?: Express.Multer.File[] };
const adjuntos = FileFieldsInterceptor([
    { name: 'imagen_portada', maxCount: 1 }, { name: 'archivos_blog', maxCount: 8 },
], { limits: { fileSize: 10 * 1024 * 1024, fieldSize: 200_000, files: 9, fields: 8 } });

@Controller('online/publicaciones')
export class PublicacionesWebController {
    constructor(private readonly publicaciones: PublicacionesWebService, private readonly permisos: PermisosService) {}

    @Get()
    @Header('Cache-Control', 'private, no-store')
    async listar(@Req() req: AuthenticatedRequest, @Query() query: Record<string, unknown>) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.listar(false, query);
    }

    @Get(':slug')
    @Header('Cache-Control', 'private, no-store')
    async consultar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.consultar(slug, false);
    }

    @Post()
    @UseInterceptors(adjuntos)
    async crear(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>, @UploadedFiles() archivos?: ArchivosBlog) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.guardar(req.user.id, body ?? {}, archivos?.imagen_portada?.[0], undefined, archivos?.archivos_blog);
    }

    @Post(':slug')
    @UseInterceptors(adjuntos)
    async actualizar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Body() body: Record<string, unknown>, @UploadedFiles() archivos?: ArchivosBlog) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.guardar(req.user.id, body ?? {}, archivos?.imagen_portada?.[0], slug, archivos?.archivos_blog);
    }

    @Get(':slug/comentarios')
    @Header('Cache-Control', 'private, no-store')
    async comentarios(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.comentarios(slug);
    }

    @Patch(':slug/comentarios/:id')
    async moderar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string, @Body('estado') estado: unknown) {
        await this.permisos.verificarAccesoModulo(req.user.id, 'blog');
        return this.publicaciones.comentarios(slug, { id, estado });
    }
}
