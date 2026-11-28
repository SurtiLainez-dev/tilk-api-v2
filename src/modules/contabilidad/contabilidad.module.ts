import { Module } from '@nestjs/common';

import { MotorContableModule } from './motor/motor-contable.module.js';
import { CatalogoModule } from './catalogo/catalogo.module.js';
import { EjerciciosModule } from './ejercicios/ejercicios.module.js';
import { SucursalesContablesModule } from './sucursales/sucursales.module.js';
import { TiposGastosModule } from './tipos-gastos/tipos-gastos.module.js';
import { CajasChicasConsultaModule } from './cajas-chicas/cajas-chicas.module.js';
import { PartidasModule } from './partidas/partidas.module.js';
import { GastosCajaChicaModule } from './gastos-caja-chica/gastos-caja-chica.module.js';

@Module({
    imports: [
        MotorContableModule,
        CatalogoModule,
        EjerciciosModule,
        SucursalesContablesModule,
        TiposGastosModule,
        CajasChicasConsultaModule,
        PartidasModule,
        GastosCajaChicaModule,
    ],
    exports: [
        MotorContableModule,
        CatalogoModule,
    ],
})
export class ContabilidadModule {}
