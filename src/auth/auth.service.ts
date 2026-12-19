
import {
    HttpException,
    Injectable,
    ServiceUnavailableException,
    UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AuthenticatedUser {
    id: number;
    usuario: string;
}

interface LaravelAuthResponse {
    success?: boolean;
    valid?: boolean;
    data?: {
        id?: number | string;
        usuario?: string;
    };
}

@Injectable()
export class AuthService {
    private readonly validaciones = new Map<string, Promise<AuthenticatedUser>>();

    constructor(
        private readonly configService: ConfigService,
    ) {}

    async validarCredenciales(email: string, password: string): Promise<AuthenticatedUser> {
        const baseUrl = this.configService.get<string>('LARAVEL_API_URL');
        if (!baseUrl) throw new ServiceUnavailableException('La autenticación no está configurada.');

        let response: Response;
        try {
            response = await fetch(baseUrl.replace(/\/+$/, '') + '/auth/session/login', {
                method: 'POST',
                headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
                signal: AbortSignal.timeout(10000),
                redirect: 'error',
            });
        } catch {
            throw new ServiceUnavailableException('No se pudo conectar con el servidor de autenticación.');
        }

        if ([400, 401, 403, 422].includes(response.status)) throw new UnauthorizedException('Correo o contraseña inválidos.');
        if (response.status === 429) throw new HttpException('Demasiados intentos. Intenta de nuevo más tarde.', 429);
        if (!response.ok) throw new ServiceUnavailableException('El servidor de autenticación no está disponible.');
        const resultado = await response.json().catch(() => null) as { success?: { token?: string } } | null;
        const token = resultado?.success?.token;
        if (typeof token !== 'string' || !token) throw new UnauthorizedException('No se pudo verificar la identidad.');
        return this.validarToken(token);
    }

    validarToken(token: string): Promise<AuthenticatedUser> {
        const enCurso = this.validaciones.get(token);
        if (enCurso) return enCurso;

        const validacion = this.consultarToken(token).finally(() => this.validaciones.delete(token));
        this.validaciones.set(token, validacion);
        return validacion;
    }

    private async consultarToken(token: string): Promise<AuthenticatedUser> {
        const baseUrl = this.configService.get<string>('LARAVEL_API_URL');
        const serviceKey = this.configService.get<string>('TILK_SERVICE_KEY');

        if (!baseUrl || !serviceKey) {
            throw new ServiceUnavailableException(
                'La autenticación no está configurada',
            );
        }

        const url = `${baseUrl.replace(/\/+$/, '')}/auth/validar-token`;
        const configurado = Number(this.configService.get('LARAVEL_TOKEN_TIMEOUT_MS') ?? 5000);
        const timeout = Number.isInteger(configurado) && configurado >= 1000 && configurado <= 15000
            ? configurado
            : 5000;

        let response: Response;

        try {
            response = await fetch(url, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${token}`,
                    'X-Tilk-Service-Key': serviceKey,
                },
                signal: AbortSignal.timeout(timeout),
                redirect: 'error',
            });
        } catch {
            throw new ServiceUnavailableException(
                'No se pudo conectar con el servidor de autenticación',
            );
        }

        if (response.status === 403) {
            throw new ServiceUnavailableException(
                'El servidor de autenticación rechazó la conexión de TILK API v2',
            );
        }

        if (response.status === 401) {
            throw new UnauthorizedException(
                'Token inválido, vencido o revocado',
            );
        }

        if (!response.ok) {
            throw new ServiceUnavailableException(
                'El servidor de autenticación no está disponible',
            );
        }

        let result: LaravelAuthResponse;

        try {
            result = (await response.json()) as LaravelAuthResponse;
        } catch {
            throw new ServiceUnavailableException(
                'Respuesta inválida del servidor de autenticación',
            );
        }

        const userId = result.data?.id;
        const usuario = result.data?.usuario;

        if (
            result.success !== true ||
            result.valid !== true ||
            !/^[1-9]\d*$/.test(String(userId ?? '')) ||
            typeof usuario !== 'string' ||
            usuario.length === 0
        ) {
            throw new UnauthorizedException(
                'No se pudo validar la identidad del usuario',
            );
        }

        return {
            id: Number(userId),
            usuario,
        };
    }
}
