import { Module } from '@nestjs/common';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { TraspasosController } from './traspasos.controller.js';
import { TraspasosService } from './traspasos.service.js';

@Module({
    imports: [PermisosModule],
    controllers: [TraspasosController],
    providers: [TraspasosService],
})
export class TraspasosModule {}
