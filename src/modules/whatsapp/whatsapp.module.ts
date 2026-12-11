
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { WhatsappController } from './whatsapp.controller.js';
import { WhatsappService } from './whatsapp.service.js';
import { ChatwootService } from './services/chatwoot.service.js';
import { WhatsappClientesService } from './services/whatsapp-clientes.service.js';
import { WhatsappSaldosService } from './services/whatsapp-saldos.service.js';
import { WhatsappAuthGuard } from './guards/whatsapp-auth.guard.js';
import { DepositosWhatsappModule } from '../web-publica/depositos-whatsapp.module.js';
import { TraspasoConsultaModule } from '../web-publica/traspaso-consulta.module.js';

import {
    Clientes,
    VentasEntity,
    PagosContratos,
    FacturasContados,
    Articulos,
    Marcas,
} from '../../database/entities/index.js';

@Module({
    imports: [
        ConfigModule,
        DepositosWhatsappModule,
        TraspasoConsultaModule,
        TypeOrmModule.forFeature([
            Clientes,
            VentasEntity,
            PagosContratos,
            FacturasContados,
            Articulos,
            Marcas,
        ]),
    ],
    controllers: [WhatsappController],
    providers: [
        WhatsappSaldosService,
        WhatsappService,
        ChatwootService,
        WhatsappClientesService,
        WhatsappAuthGuard,
    ],
    exports: [
        WhatsappService,
        ChatwootService,
        WhatsappClientesService,
    ],
})
export class WhatsappModule {}
