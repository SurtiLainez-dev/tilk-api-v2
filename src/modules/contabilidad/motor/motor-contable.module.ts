import { Module } from '@nestjs/common';
import { MotorContableService } from './motor-contable.service.js';
import { ConfiguracionContableService } from './configuracion-contable.service.js';
@Module({providers:[MotorContableService,ConfiguracionContableService],exports:[MotorContableService,ConfiguracionContableService]})
export class MotorContableModule {}
