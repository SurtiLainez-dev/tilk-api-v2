
import { Module } from '@nestjs/common';

// Módulo de Caja
import { CajaModule} from "../caja/caja.module.js";

// Controlador principal
import { InventarioController } from './inventario.controller.js';

// Servicios de inventario
import { InventarioService } from './inventario.service.js';
import { InventarioStockService } from './inventario-stock.service.js';

// Módulo de precios
import { PreciosModule } from './precios/precios.module.js';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { SeriesFacturacionController } from './series-facturacion.controller.js';
import { SeriesFacturacionService } from './series-facturacion.service.js';
import { ConfiguracionPreciosService } from './precios/configuracion-precios.service.js';
import { PermisosMotocicletasController, PermisosMotocicletasService } from './permisos-motocicletas.js';

import { ArticulosEdicionController } from './articulos-edicion.controller.js';

@Module({
    imports: [
        CajaModule,
        PreciosModule,
        PermisosModule,
    ],

    controllers: [
        InventarioController,
        ArticulosEdicionController,
        SeriesFacturacionController,
        PermisosMotocicletasController,
    ],

    providers: [
        InventarioService,
        InventarioStockService,
        SeriesFacturacionService,
        ConfiguracionPreciosService,
        PermisosMotocicletasService,
    ],

    exports: [
        InventarioService,
        InventarioStockService,
    ],
})
export class InventarioModule {}
