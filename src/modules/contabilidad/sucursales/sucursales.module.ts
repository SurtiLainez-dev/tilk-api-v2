import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { SucursalesContablesController } from './sucursales.controller.js';
import { SucursalesContablesService } from './sucursales.service.js';

@Module({
    imports: [PermisosModule],
    controllers: [SucursalesContablesController],
    providers: [SucursalesContablesService],
})
export class SucursalesContablesModule {}
