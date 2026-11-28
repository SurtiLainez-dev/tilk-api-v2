import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, Res, ValidationPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import type { FastifyReply } from 'fastify';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { Public } from '../../../auth/decorators/public.decorator.js';
import { PartidaPdfService } from './partida-pdf.service.js';
import { PartidasService } from './partidas.service.js';
import { LibroDiarioPdfService } from './libro-diario-pdf.service.js';

class RangoDiarioDto {
    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    desde!: string;

    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    hasta!: string;
}

class FiltroPartidasDto extends RangoDiarioDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(10000)
    pagina = 1;

    @IsOptional()
    @IsIn(['diario', 'partidas'])
    vista?: 'diario' | 'partidas';
}

@Controller()
export class PartidasController {
    constructor(
        private readonly partidas: PartidasService,
        private readonly pdf: PartidaPdfService,
        private readonly diario: LibroDiarioPdfService,
    ) {}

    @Get('contabilidad/partidas')
    listar(@Req() req: AuthenticatedRequest, @Query(new ValidationPipe({ transform: true, whitelist: true })) filtro: FiltroPartidasDto) {
        return this.partidas.listar(String(req.user.id), filtro.desde, filtro.hasta, filtro.pagina, filtro.vista === 'diario');
    }

    @Get('contabilidad/partidas/:slug')
    detalle(@Req() req: AuthenticatedRequest, @Param('slug', new ParseUUIDPipe()) slug: string) {
        return this.partidas.detalle(String(req.user.id), slug);
    }

    @Post('contabilidad/partidas/:slug/enlace')
    enlace(@Req() req: AuthenticatedRequest, @Param('slug', new ParseUUIDPipe()) slug: string) {
        return this.partidas.crearEnlace(String(req.user.id), slug);
    }

    @Post('contabilidad/libro-diario/enlace')
    enlaceDiario(@Req() req: AuthenticatedRequest, @Body(new ValidationPipe({ whitelist: true })) rango: RangoDiarioDto) {
        return this.partidas.crearEnlaceDiario(String(req.user.id), rango);
    }

    @Public()
    @Get('p/:codigo')
    async visualizar(@Param('codigo') codigo: string, @Res() reply: FastifyReply) {
        const documento = await this.partidas.desdeEnlace(codigo);
        const pdf = documento.tipo === 'diario'
            ? await this.diario.generar(documento)
            : await this.pdf.generar(documento.partida);
        const archivo = documento.tipo === 'diario'
            ? `libro-diario-${documento.desde}-${documento.hasta}`
            : 'partida-' + documento.partida.correlativo.replace(/[^a-zA-Z0-9_-]/g, '_');
        return reply.header('Content-Type', 'application/pdf')
            .header('Content-Disposition', `inline; filename="${archivo}.pdf"`)
            .header('Cache-Control', 'private, no-store')
            .header('Referrer-Policy', 'no-referrer')
            .send(pdf);
    }
}
