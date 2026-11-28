import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { TiposGastosController } from './tipos-gastos.controller.js';
import { TiposGastosService } from './tipos-gastos.service.js';

@Module({
    imports: [PermisosModule],
    controllers: [TiposGastosController],
    providers: [TiposGastosService],
})
export class TiposGastosModule {}
