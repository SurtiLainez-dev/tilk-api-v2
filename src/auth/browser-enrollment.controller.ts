import { Body, Controller, ForbiddenException, Get, Header, Headers, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { IsBoolean, IsEmail, IsInt, IsString, IsUUID, Length, Min } from 'class-validator';
import type { Request } from 'express';
import { BrowserEnrollmentService } from './browser-enrollment.service.js';
import { Public } from './decorators/public.decorator.js';
import type { AuthenticatedRequest } from './guards/passport-auth.guard.js';

class InviteBrowserDto {
    @IsInt()
    @Min(1)
    userId!: number;
}

class RegisterBrowserDto {
    @IsString()
    @Length(43, 43)
    token!: string;

    @IsEmail()
    @Length(1, 254)
    email!: string;

    @IsString()
    @Length(1, 1024)
    password!: string;

    @IsString()
    @Length(100, 180)
    clave!: string;

    @IsString()
    @Length(86, 86)
    firma!: string;
}

class BrowserDecisionDto {
    @IsBoolean()
    approve!: boolean;
}

class BrowserIdDto {
    @IsUUID()
    id!: string;
}

class BrowserProofDto extends BrowserIdDto {
    @IsString()
    @Length(43, 43)
    reto!: string;

    @IsString()
    @Length(86, 86)
    firma!: string;
}

class BindBrowserDto extends BrowserIdDto {
    @IsInt()
    @Min(1)
    userId!: number;

    @IsString()
    @Length(16, 8192)
    token!: string;
}

@Controller('auth/browser-devices')
export class BrowserEnrollmentController {
    constructor(private readonly enrollment: BrowserEnrollmentService) {}

    private admin(req: AuthenticatedRequest) {
        if (req.user.id !== 2) throw new ForbiddenException('Acceso reservado al administrador de dispositivos');
    }

    @Post('device/:uuid/invite')
    @Header('Cache-Control', 'no-store')
    invite(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Body() body: InviteBrowserDto) {
        this.admin(req);
        return this.enrollment.invite(this.enrollment.origin(req.headers.origin), uuid, body.userId, req.user.id);
    }

    @Get('device/:uuid')
    @Header('Cache-Control', 'no-store')
    list(@Req() req: AuthenticatedRequest, @Param('uuid', ParseUUIDPipe) uuid: string, @Headers('x-tilk-enrollment-origin') origin: string) {
        this.admin(req);
        return this.enrollment.list(this.enrollment.origin(origin), uuid);
    }

    @Post('request/:id/decision')
    @Header('Cache-Control', 'no-store')
    decision(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: BrowserDecisionDto) {
        this.admin(req);
        return this.enrollment.decision(this.enrollment.origin(req.headers.origin), id, body.approve, req.user.id);
    }

    @Public()
    @Post('register')
    @Header('Cache-Control', 'no-store')
    register(@Req() req: Request, @Body() body: RegisterBrowserDto) {
        return this.enrollment.register(this.enrollment.origin(req.headers.origin), body, req.headers['user-agent'] ?? '');
    }

    @Public()
    @Post('challenge')
    @Header('Cache-Control', 'no-store')
    challenge(@Headers('origin') origin: string, @Body() body: BrowserIdDto) {
        return this.enrollment.challenge(this.enrollment.origin(origin), body.id);
    }

    @Public()
    @Post('prove')
    @Header('Cache-Control', 'no-store')
    prove(@Headers('origin') origin: string, @Body() body: BrowserProofDto) {
        return this.enrollment.prove(this.enrollment.origin(origin), body.id, body.reto, body.firma);
    }

    @Public()
    @Post('bind')
    @Header('Cache-Control', 'no-store')
    bind(@Headers('origin') origin: string, @Headers('x-tilk-browser-service') key: string, @Body() body: BindBrowserDto) {
        return this.enrollment.bind(this.enrollment.origin(origin), body.id, body.userId, body.token, key);
    }
}