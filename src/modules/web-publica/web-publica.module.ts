import { Module } from '@nestjs/common';
import { DocumentosModule } from '../documentos/documentos.module.js';
import { WebPublicaController } from './web-publica.controller.js';
import { GarantiasPublicasController } from './garantias-publicas.controller.js';
import { GarantiasPublicasService } from './garantias-publicas.service.js';
import { EvidenciaGarantiaService } from './evidencia-garantia.service.js';

@Module({
    imports: [DocumentosModule],
    controllers: [WebPublicaController, GarantiasPublicasController],
    providers: [GarantiasPublicasService, EvidenciaGarantiaService],
})
export class WebPublicaModule {}
