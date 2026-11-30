
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Users } from '../../database/entities/index.js';
import { UsuariosService } from './usuarios.service.js';

import { CloudronService } from './cloudron.service.js';
import { UsuariosBuzonesController } from './usuarios-buzones.controller.js';
import { UsuariosBuzonesService } from './usuarios-buzones.service.js';
import { UsuariosPasswordController } from './usuarios-password.controller.js';
import { UsuariosPasswordService } from './usuarios-password.service.js';

@Module({
    controllers: [UsuariosBuzonesController, UsuariosPasswordController],
    imports: [
        TypeOrmModule.forFeature([Users]),
    ],
    providers: [
        CloudronService,
        UsuariosBuzonesService,
        UsuariosPasswordService,
        UsuariosService,
    ],
    exports: [
        UsuariosService,
    ],
})
export class UsuariosModule {}
