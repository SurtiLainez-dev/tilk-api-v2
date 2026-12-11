import { Body, Controller, Get, Header, Headers, Param, Patch, Post, Query, Req, Res, UploadedFile, UseInterceptors, ValidationPipe } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { Public } from '../../../auth/decorators/public.decorator.js';
import { AuthService } from '../../../auth/auth.service.js';
import type { AuthenticatedRequest } from '../../../auth/guards/passport-auth.guard.js';
import { CajasChicasConsultaService } from '../cajas-chicas/cajas-chicas.service.js';
import { DocumentosMultipartService } from '../../documentos/documentos-multipart.service.js';
import { GastosCajaChicaService } from './gastos-caja-chica.service.js';
import { ConsultarEnlaceReciboDto, GastoCajaChicaDto, ResolverEnlaceReciboDto, ResolverReciboDto, SolicitarReciboDto } from './gastos-caja-chica.dto.js';
import { RecibosPagoService } from './recibos-pago.service.js';
import { ReciboPagoPdfService } from './recibo-pago-pdf.service.js';

const body = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });

@Controller()
export class GastosCajaChicaController {
    constructor(private readonly gastos: GastosCajaChicaService, private readonly recibos: RecibosPagoService,
        private readonly documentos: DocumentosMultipartService, private readonly pdf: ReciboPagoPdfService, private readonly auth: AuthService, private readonly cajasChicas: CajasChicasConsultaService) {}

    @Get('caja/chica/:slug')
    async resumen(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Query('periodo') periodo?: string) {
        const ctx = await this.gastos.contextoCaja(String(req.user.id), token, slug);
        const [resumen, recibos] = await Promise.all([this.gastos.resumen(ctx, periodo), this.recibos.listarCaja(ctx)]);
        return { ...resumen, recibos };
    }

    @Get('caja/chica/:slug/proveedores')
    async proveedores(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Query('q') q = '') {
        await this.gastos.contextoCaja(String(req.user.id), token, slug);
        return this.gastos.proveedores(q);
    }

    @Post('caja/chica/:slug/recibos')
    async solicitar(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Body(body) dto: SolicitarReciboDto) {
        const ctx = await this.gastos.contextoCaja(String(req.user.id), token, slug);
        return this.recibos.solicitar(ctx, dto, req.user.usuario);
    }

    @Post('caja/chica/:slug/gastos')
    @UseInterceptors(FileInterceptor('comprobante', { storage: memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }))
    async registrar(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Body(body) dto: GastoCajaChicaDto, @UploadedFile() archivo?: Express.Multer.File) {
        const ctx = await this.gastos.contextoCaja(String(req.user.id), token, slug);
        const comprobante = archivo && this.documentos.procesarArchivo(archivo, {
            campoArchivo: 'comprobante', tipoPermitido: 'application/pdf', maxMB: 15,
        });
        return this.gastos.registrar(ctx, dto, comprobante);
    }

    @Get('caja/chica/:slug/gastos/:id/comprobante')
    async comprobante(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Param('id') id: string) {
        return this.gastos.comprobante(await this.gastos.contextoCaja(String(req.user.id), token, slug), id);
    }

    @Get('contabilidad/cajas-chicas/:slug/gastos/:id/comprobante')
    async comprobanteContable(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string) {
        return this.gastos.comprobante(await this.gastos.contextoContable(String(req.user.id), slug), id);
    }

    @Get('contabilidad/recibos-pago')
    listar(@Req() req: AuthenticatedRequest, @Query('estado') estado?: string, @Query('pagina') pagina?: string) {
        return this.recibos.listar(String(req.user.id), estado, pagina);
    }

    @Public()
    @Header('Cache-Control', 'no-store')
    @Post('contabilidad/recibos-pago/enlace/consultar')
    enlace(@Body(body) dto: ConsultarEnlaceReciboDto) {
        return this.recibos.enlace(dto.token);
    }

    @Public()
    @Header('Cache-Control', 'no-store')
    @Post('contabilidad/recibos-pago/enlace/resolver')
    async resolverEnlace(@Req() req: Request, @Body(body) dto: ResolverEnlaceReciboDto) {
        const recibo = await this.recibos.enlace(dto.token);
        const usuario = await this.auth.validarCredenciales(dto.email, dto.password);
        return this.recibos.resolver(String(usuario.id), String(recibo.id), dto, (req.ip ?? '').slice(0, 100),
            (req.headers['user-agent'] ?? '').slice(0, 500), dto.token);
    }

    @Patch('contabilidad/recibos-pago/:id')
    resolver(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body(body) dto: ResolverReciboDto) {
        return this.recibos.resolver(String(req.user.id), id, dto, (req.ip ?? '').slice(0, 100),
            (req.headers['user-agent'] ?? '').slice(0, 500));
    }

    @Get('caja/chica/:slug/recibos/:id/pdf')
    async pdfCaja(@Req() req: AuthenticatedRequest, @Headers('x-caja-token') token: string,
        @Param('slug') slug: string, @Param('id') id: string, @Res() res: Response) {
        const ctx = await this.gastos.contextoCaja(String(req.user.id), token, slug);
        return this.enviarPdf(res, await this.recibos.paraImprimir(ctx.empresa, id, ctx.fondo));
    }

    @Get('auditoria/cajas/chicas/:slug/movimientos/:id/recibo')
    async pdfAuditoria(@Req() req: AuthenticatedRequest, @Param('slug') slug: string, @Param('id') id: string,
        @Res() res: Response) {
        return this.enviarPdf(res, await this.recibos.paraImprimirMovimiento(
            await this.cajasChicas.empresa(String(req.user.id), 'auditoria'), id, slug,
        ));
    }

    @Get('contabilidad/recibos-pago/:id/pdf')
    async pdfContabilidad(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Res() res: Response) {
        return this.enviarPdf(res, await this.recibos.paraImprimir(await this.gastos.empresa(String(req.user.id), true), id));
    }

    private async enviarPdf(res: Response, recibo: Record<string, string>) {
        return res.header('Content-Type', 'application/pdf')
            .header('Content-Disposition', 'inline; filename="recibo-de-pago.pdf"')
            .header('Cache-Control', 'private, no-store').send(await this.pdf.generar(recibo));
    }
}




