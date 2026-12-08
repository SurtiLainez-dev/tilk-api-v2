
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class WhatsappAuthGuard implements CanActivate {

    constructor(private readonly configService: ConfigService) {}

    canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest<RawBodyRequest<Request>>();
        const firma = request.headers['x-chatwoot-signature'];
        const timestamp = request.headers['x-chatwoot-timestamp'];
        if (firma !== undefined || timestamp !== undefined) {
            const secreto = this.configService.get<string>('CHATWOOT_WEBHOOK_SECRET');
            if (secreto && request.rawBody && typeof firma === 'string'
                && typeof timestamp === 'string' && /^\d{10}$/.test(timestamp)
                && Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <= 300) {
                const esperado = 'sha256=' + createHmac('sha256', secreto)
                    .update(timestamp + '.').update(request.rawBody).digest('hex');
                if (this.iguales(firma, esperado)) return true;
            }
            throw new UnauthorizedException('Firma de Chatwoot inválida');
        }

        const recibido = request.headers['x-whatsapp-secret'];
        const configurado = this.configService.get<string>('WHATSAPP_WEBHOOK_SECRET');
        if (configurado && typeof recibido === 'string' && this.iguales(recibido, configurado)) return true;
        throw new UnauthorizedException('Integración WhatsApp no autorizada');
    }

    private iguales(recibido: string, esperado: string): boolean {
        const a = Buffer.from(recibido);
        const b = Buffer.from(esperado);
        return a.length === b.length && timingSafeEqual(a, b);
    }
}
