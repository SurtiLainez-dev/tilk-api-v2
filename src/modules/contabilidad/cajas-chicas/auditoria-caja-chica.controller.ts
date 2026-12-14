import { Body, Controller, Get, Param, Post, Req, Res, UsePipes, ValidationPipe } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { PartidaPdfService } from '../partidas/partida-pdf.service.js';
import { IsBoolean, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { AuditoriaCajaChicaService } from './auditoria-caja-chica.service.js';
import { FondeoCajaChicaService } from './fondeo.service.js';
import { RevertirFondeoDto } from './fondeo.dto.js';

class RevisarDto {
    @IsBoolean()
    revisado!: boolean;
}

class ComentarioMovimientoDto {
    @IsString()
    @Matches(/\S/)
    @MaxLength(2000)
    comentario!: string;
}

class CerrarDto {
    @Matches(/^[1-9]\d{0,19}$/)
    asignacion_id!: string;

    @IsString()
    @Matches(/\S/)
    @MaxLength(100)
    destino!: string;

    @IsString()
    @Matches(/\S/)
    @MaxLength(500)
    comentario!: string;
}

@Controller('auditoria/cajas/chicas')
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class AuditoriaCajaChicaController {
    constructor(private readonly auditoria: AuditoriaCajaChicaService, private readonly fondeo: FondeoCajaChicaService, private readonly pdf: PartidaPdfService) {}

    @Get()
    listar(@Req() req: AuthenticatedRequest) {
        return this.auditoria.listar(String(req.user.id));
    }

    @Get(':slug')
    detalle(@Req() req: AuthenticatedRequest, @Param('slug') slug: string) {
        return this.auditoria.detalle(String(req.user.id), slug);
    }

    @Get(':slug/movimientos/:id/partida')
    lineas(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string) {
        return this.auditoria.lineas(String(req.user.id), slug, id);
    }

    @Get(':slug/movimientos/:id/documento-partida')
    documentoPartida(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string) {
        return this.auditoria.documentoPartida(String(req.user.id), slug, id);
    }

    @Get(':slug/movimientos/:id/partida/pdf')
    async pdfPartida(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string, @Res() reply: FastifyReply) {
        const partida = await this.auditoria.documentoPartida(String(req.user.id), slug, id);
        const nombre = partida.correlativo.replace(/[^a-zA-Z0-9_-]/g, '_');
        return reply.header('Content-Type', 'application/pdf')
            .header('Content-Disposition', 'inline; filename="partida-' + nombre + '.pdf"')
            .header('Cache-Control', 'private, no-store')
            .send(await this.pdf.generar(partida));
    }

    @Get(':slug/movimientos/:id/comprobante')
    comprobante(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string) {
        return this.auditoria.comprobante(String(req.user.id), slug, id);
    }

    @Post(':slug/movimientos/:id/revision')
    revisar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() dto: RevisarDto) {
        return this.auditoria.revisar(String(req.user.id), slug, id, dto.revisado);
    }

    @Get(':slug/movimientos/:id/comentarios')
    comentarios(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string) {
        return this.auditoria.comentarios(String(req.user.id), slug, id);
    }

    @Post(':slug/movimientos/:id/comentarios')
    comentar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() dto: ComentarioMovimientoDto) {
        return this.auditoria.comentar(String(req.user.id), slug, id, dto.comentario.trim());
    }

    @Post(':slug/movimientos/:id/reversion')
    revertir(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() dto: RevertirFondeoDto) {
        return this.fondeo.revertirGasto(String(req.user.id), slug, id, dto.motivo, true);
    }

    @Post(':slug/cierre')
    cerrar(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Body() dto: CerrarDto) {
        return this.auditoria.cerrar(String(req.user.id), slug, dto.asignacion_id, dto.destino.trim(), dto.comentario.trim());
    }
}
