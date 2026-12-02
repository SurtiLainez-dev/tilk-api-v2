import { Module } from '@nestjs/common';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { PoliticasGarantiaController } from './politicas-garantia.controller.js';
import { PoliticasGarantiaService } from './politicas-garantia.service.js';

@Module({
    imports: [PermisosModule],
    controllers: [PoliticasGarantiaController],
    providers: [PoliticasGarantiaService],
})
export class PoliticasGarantiaModule {}
