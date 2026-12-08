import { Body, Controller, Get, Header, Headers, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { DepositosWhatsappService, MAX_COMPROBANTE_BYTES } from './depositos-whatsapp.service.js';

@Public()
@Controller('web/depositos-whatsapp')
export class DepositosWhatsappController {
    constructor(private readonly depositos: DepositosWhatsappService) {}

    @Get()
    @Header('Cache-Control', 'no-store')
    consultar(@Headers('x-deposito-token') token?: string) {
        return this.depositos.consultar(token);
    }

    @Post()
    @Header('Cache-Control', 'no-store')
    @UseInterceptors(FileInterceptor('comprobante', { limits: {
        fileSize: MAX_COMPROBANTE_BYTES, files: 1, fields: 3, fieldSize: 1024,
    } }))
    registrar(
        @Headers('x-deposito-token') token: string | undefined,
        @Body() body: Record<string, unknown>,
        @UploadedFile() comprobante?: Express.Multer.File,
    ) {
        return this.depositos.registrar(token, body, comprobante);
    }
}
