import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { PartidasController } from './partidas.controller.js';
import { PartidasService } from './partidas.service.js';
import { PartidaPdfService } from './partida-pdf.service.js';
import { LibroDiarioPdfService } from './libro-diario-pdf.service.js';

@Module({
    imports: [PermisosModule],
    exports: [PartidasService, PartidaPdfService],
    controllers: [PartidasController],
    providers: [PartidasService, PartidaPdfService, LibroDiarioPdfService],
})
export class PartidasModule {}
