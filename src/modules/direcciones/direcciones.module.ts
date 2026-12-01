import { Module } from '@nestjs/common';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { DireccionesController } from './direcciones.controller.js';
import { DireccionesService } from './direcciones.service.js';

@Module({
  imports: [PermisosModule],
  controllers: [DireccionesController],
  providers: [DireccionesService],
})
export class DireccionesModule {}
