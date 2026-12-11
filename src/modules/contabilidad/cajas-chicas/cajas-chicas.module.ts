import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { CajasChicasConsultaController } from './cajas-chicas.controller.js';
import { CajasChicasConsultaService } from './cajas-chicas.service.js';
import { MotorContableModule } from '../motor/motor-contable.module.js';
import { FondeoCajaChicaService } from './fondeo.service.js';

import { AuditoriaCajaChicaController } from './auditoria-caja-chica.controller.js';
import { AuditoriaCajaChicaService } from './auditoria-caja-chica.service.js';

import { PartidasModule } from '../partidas/partidas.module.js';

@Module({
    imports: [PermisosModule, MotorContableModule, PartidasModule],
    exports: [CajasChicasConsultaService],
    controllers: [CajasChicasConsultaController, AuditoriaCajaChicaController],
    providers: [CajasChicasConsultaService, FondeoCajaChicaService, AuditoriaCajaChicaService],
})
export class CajasChicasConsultaModule {}
