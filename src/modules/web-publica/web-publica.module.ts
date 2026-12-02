import { Module } from '@nestjs/common';
import { DocumentosModule } from '../documentos/documentos.module.js';
import { WebPublicaController } from './web-publica.controller.js';
import { GarantiasPublicasController } from './garantias-publicas.controller.js';
import { GarantiasPublicasService } from './garantias-publicas.service.js';
import { EvidenciaGarantiaService } from './evidencia-garantia.service.js';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { PublicacionesWebController } from './publicaciones-web.controller.js';
import { PublicacionesWebService } from './publicaciones-web.service.js';
import { BlogExtrasService } from './blog-extras.service.js';

@Module({
    imports: [DocumentosModule, PermisosModule],
    controllers: [WebPublicaController, GarantiasPublicasController, PublicacionesWebController],
    providers: [GarantiasPublicasService, EvidenciaGarantiaService, PublicacionesWebService, BlogExtrasService],
})
export class WebPublicaModule {}
