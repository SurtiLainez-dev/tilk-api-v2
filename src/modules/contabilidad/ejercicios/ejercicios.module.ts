import { Module } from '@nestjs/common';
import { PermisosModule } from '../../../common/permisos/permisos.module.js';
import { EjerciciosController } from './ejercicios.controller.js';
import { EjerciciosService } from './ejercicios.service.js';

@Module({
    imports: [PermisosModule],
    controllers: [EjerciciosController],
    providers: [EjerciciosService],
})
export class EjerciciosModule {}
