import { Module } from '@nestjs/common';
import { WhatsappModule } from '../whatsapp/whatsapp.module.js';
import { CobrosController } from './cobros.controller.js';
import { CobrosService } from './cobros.service.js';

@Module({
    imports: [WhatsappModule],
    controllers: [CobrosController],
    providers: [CobrosService],
})
export class CobrosModule {}
