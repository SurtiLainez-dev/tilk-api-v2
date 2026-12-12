import { Module } from '@nestjs/common';
import { FacturacionVentasService } from './facturacion-ventas.service.js';
import { CajaModule } from '../caja/caja.module.js';
import { CalendarioPagosController } from './calendario-pagos.controller.js';
import { CalendarioPagosService } from './calendario-pagos.service.js';

@Module({
    imports: [CajaModule],
    controllers: [CalendarioPagosController],
    providers: [FacturacionVentasService, CalendarioPagosService],
    exports: [FacturacionVentasService],
})
export class FacturacionVentasModule {}
