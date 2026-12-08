
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';

import { BrowserEnrollmentController } from './browser-enrollment.controller.js';
import { BrowserEnrollmentService } from './browser-enrollment.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { PassportAuthGuard } from './guards/passport-auth.guard.js';

@Module({
    imports: [ConfigModule],
    controllers: [AuthController, BrowserEnrollmentController],
    providers: [
        AuthService,
        BrowserEnrollmentService,
        {
            provide: APP_GUARD,
            useClass: PassportAuthGuard,
        },
    ],
    exports: [AuthService, BrowserEnrollmentService, ConfigModule],
})
export class AuthModule {}
