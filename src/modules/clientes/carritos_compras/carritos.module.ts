import { Module } from '@nestjs/common';

import { CajaModule } from '../../caja/caja.module.js';

import { CarritosController } from './carritos.controller.js';
import { CarritosService } from './carritos.service.js';
import { CarritosConsultasService } from './carritos-consultas.service.js';
import { CarritosArticulosService } from './carritos-articulos.service.js';
import { CarritosGuardarService } from './carritos-guardar.service.js';
import { CarritosRegaliasService } from './carritos-regalias.service.js';
import { CarritosFacturacionController } from './carritos-facturacion.controller.js';
import { CarritosFacturacionService } from './carritos-facturacion.service.js';
import { CarritosUnidadesService } from './carritos-unidades.service.js';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';

@Module({
    imports: [
        CajaModule,
        PermisosModule,
    ],

    controllers: [
        CarritosController,
        CarritosFacturacionController
    ],

    providers: [
        CarritosService,
        CarritosConsultasService,
        CarritosArticulosService,
        CarritosGuardarService,
        CarritosRegaliasService,
        CarritosFacturacionService,
        CarritosUnidadesService,
    ],

    exports: [
        CarritosService,
        CarritosConsultasService,
        CarritosGuardarService,
    ],
})
export class CarritosModule {}
