import { Module } from '@nestjs/common';
import { DepositosWhatsappController } from './depositos-whatsapp.controller.js';
import { DepositosWhatsappService } from './depositos-whatsapp.service.js';

@Module({
    controllers: [DepositosWhatsappController],
    providers: [DepositosWhatsappService],
    exports: [DepositosWhatsappService],
})
export class DepositosWhatsappModule {}
