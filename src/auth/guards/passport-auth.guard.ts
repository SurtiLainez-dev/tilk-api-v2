
import {CanActivate, ExecutionContext, Injectable, UnauthorizedException,} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BrowserEnrollmentService } from '../browser-enrollment.service.js';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import {AuthService, type AuthenticatedUser,} from '../auth.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { WHATSAPP_AUTH_KEY } from '../../modules/whatsapp/decorators/whatsapp-auth.decorator.js';

export interface AuthenticatedRequest extends Request {user: AuthenticatedUser;}

@Injectable()
export class PassportAuthGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly authService: AuthService,
        private readonly config: ConfigService,
        private readonly enrollment: BrowserEnrollmentService,
    ) {}

    async canActivate(context: ExecutionContext,): Promise<boolean> {
        const isPublic = this.reflector.getAllAndOverride<boolean>(
            IS_PUBLIC_KEY,
            [context.getHandler(), context.getClass()],
        );

        if (isPublic) {
            return true;
        }

        const esWhatsapp = this.reflector.getAllAndOverride<boolean>(
            WHATSAPP_AUTH_KEY,
            [context.getHandler(), context.getClass()],
        );

        if (esWhatsapp) {
            return true;
        }

        const request = context
            .switchToHttp()
            .getRequest<AuthenticatedRequest>();

        const authorization = request.headers.authorization;

        if (!authorization) {
            throw new UnauthorizedException(
                'No se proporcionó un token de autenticación',
            );
        }

        const match = /^Bearer ([^\s]+)$/i.exec(authorization);

        if (!match) {
            throw new UnauthorizedException(
                'El token debe enviarse como Bearer',
            );
        }

        const token = match[1];

        request.user = await this.authService.validarToken(token);
        if (this.config.get('TILK_BROWSER_ACCESS_REQUIRED') === 'true') {
            const header = request.headers['x-tilk-browser-proof'];
            let proof: { id?: string; reto?: string; firma?: string } | null;
            try {
                proof = typeof header === 'string' && header.length < 300 ? JSON.parse(header) : null;
            } catch {
                proof = null;
            }
            if (!proof || typeof proof.id !== 'string' || typeof proof.reto !== 'string' || typeof proof.firma !== 'string'
                || !/^[a-f0-9-]{36}$/i.test(proof.id) || !/^[\w-]{43}$/.test(proof.reto) || !/^[\w-]{86}$/.test(proof.firma)) {
                throw new UnauthorizedException('Se requiere comprobar el navegador registrado');
            }
            const origin = this.enrollment.origin(request.headers.origin ?? request.get('X-Tilk-Enrollment-Origin'));
            await this.enrollment.assertBound(proof.id, token);
            const { userId } = await this.enrollment.prove(origin, proof.id, proof.reto, proof.firma);
            if (userId !== request.user.id) throw new UnauthorizedException('El navegador no está registrado para esta cuenta');
        }

        return true;
    }


}
