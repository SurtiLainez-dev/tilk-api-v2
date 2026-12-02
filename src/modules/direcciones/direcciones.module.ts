import { Module } from '@nestjs/common';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { DireccionesController } from './direcciones.controller.js';
import { DireccionesService } from './direcciones.service.js';
import { TokensDireccionController } from './tokens-direccion.controller.js';
import { TokensDireccionService } from './tokens-direccion.service.js';

@Module({
  imports: [PermisosModule],
  controllers: [DireccionesController, TokensDireccionController],
  providers: [DireccionesService, TokensDireccionService],
})
export class DireccionesModule {}
