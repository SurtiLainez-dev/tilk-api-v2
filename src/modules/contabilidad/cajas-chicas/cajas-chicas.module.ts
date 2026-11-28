import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { CajasChicasConsultaController } from './cajas-chicas.controller.js';
import { CajasChicasConsultaService } from './cajas-chicas.service.js';
import { MotorContableModule } from '../motor/motor-contable.module.js';
import { FondeoCajaChicaService } from './fondeo.service.js';

@Module({
    imports: [PermisosModule, MotorContableModule],
    controllers: [CajasChicasConsultaController],
    providers: [CajasChicasConsultaService, FondeoCajaChicaService],
})
export class CajasChicasConsultaModule {}
