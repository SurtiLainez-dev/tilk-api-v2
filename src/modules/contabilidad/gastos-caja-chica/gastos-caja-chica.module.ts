import { Module } from '@nestjs/common';
import { AuthModule } from '../../../auth/auth.module.js';
import { DocumentosModule } from '../../documentos/documentos.module.js';
import { CajaModule } from '../../caja/caja.module.js';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { MotorContableModule } from '../motor/motor-contable.module.js';
import { GastosCajaChicaController } from './gastos-caja-chica.controller.js';
import { GastosCajaChicaService } from './gastos-caja-chica.service.js';
import { RecibosPagoService } from './recibos-pago.service.js';
import { ReciboPagoPdfService } from './recibo-pago-pdf.service.js';

import { CajasChicasConsultaModule } from '../cajas-chicas/cajas-chicas.module.js';

@Module({
    imports: [CajasChicasConsultaModule, AuthModule, CajaModule, DocumentosModule, PermisosModule, MotorContableModule],
    controllers: [GastosCajaChicaController],
    providers: [GastosCajaChicaService, RecibosPagoService, ReciboPagoPdfService],
})
export class GastosCajaChicaModule {}
