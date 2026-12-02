import { Module } from '@nestjs/common';

import { TypeOrmModule } from '@nestjs/typeorm';

import {
    VentasEntity,
    Sucursals,
    Colaboradors,
    CobSegmentos,
    CobPortafolios,} from '../../database/entities/index.js';

import {VentasController,} from './ventas.controller.js';
import {VentasService,} from './ventas.service.js';
import { VentasCodigoService } from './ventas-codigo.service.js';
import { GarantiaVentaService } from './garantia-venta.service.js';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { CobPortafoliosModule } from '../cobros/portafolios/cob-portafolios.module.js';

@Module({

    imports: [

        TypeOrmModule.forFeature([

            VentasEntity,
            Sucursals,
            Colaboradors,
            CobSegmentos,
            CobPortafolios,
        ]),
        CobPortafoliosModule,
        PermisosModule,
    ],

    controllers: [

        VentasController,

    ],

    providers: [

        VentasService,
        GarantiaVentaService,
        VentasCodigoService
    ],

    exports: [

        VentasService,

    ],

})
export class VentasModule {}
