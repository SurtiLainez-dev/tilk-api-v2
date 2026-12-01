import { Body, Controller, Header, Headers, Param, ParseIntPipe, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { GarantiasPublicasService, type SesionGarantia } from './garantias-publicas.service.js';
import { EvidenciaGarantiaService, PARTE_BYTES } from './evidencia-garantia.service.js';

@Public()
@Controller('web/garantias')
export class GarantiasPublicasController {
    constructor(private readonly garantias: GarantiasPublicasService, private readonly evidencia: EvidenciaGarantiaService) {}

    private sesion(token: string) {
        return this.garantias.verificar<SesionGarantia>('sesion', token);
    }

    @Post('consulta')
    @Header('Cache-Control', 'no-store')
    consultar(@Body() body: Record<string, unknown>) {
        return this.garantias.consultar(body?.identidad, body?.nacimiento, body?.captcha);
    }

    @Post('evidencia')
    iniciar(@Headers('x-garantia-sesion') token: string, @Body() body: Record<string, unknown>) {
        return this.evidencia.iniciar(this.sesion(token), body?.nombre, body?.mime, body?.size);
    }

    @Post('evidencia/parte/:numero')
    @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: PARTE_BYTES + 1, files: 1, fields: 0 } }))
    parte(
        @Headers('x-garantia-sesion') token: string,
        @Headers('x-garantia-subida') subida: string,
        @Param('numero', ParseIntPipe) numero: number,
        @UploadedFile() archivo?: Express.Multer.File,
    ) {
        return this.evidencia.parte(this.sesion(token), subida, numero, archivo);
    }

    @Post('evidencia/completar')
    completar(@Headers('x-garantia-sesion') token: string, @Headers('x-garantia-subida') subida: string) {
        return this.evidencia.completar(this.sesion(token), subida);
    }

    @Post('fichas')
    @Header('Cache-Control', 'no-store')
    finalizar(@Headers('x-garantia-sesion') token: string, @Body() body: Record<string, unknown>) {
        return this.garantias.finalizar(this.sesion(token), body?.cuenta, body?.articulo, body?.problema, body?.evidencias);
    }
}
