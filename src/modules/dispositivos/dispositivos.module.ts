import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CertificadosDispositivoService } from './certificados-dispositivo.service.js';
import { DispositivosController } from './dispositivos.controller.js';
import { DispositivosService } from './dispositivos.service.js';
import { TilkSignerService } from './tilk-signer.service.js';

@Module({
    imports: [ConfigModule],
    controllers: [DispositivosController],
    providers: [DispositivosService, CertificadosDispositivoService, TilkSignerService],
})
export class DispositivosModule {}
