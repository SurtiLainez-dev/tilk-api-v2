import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';

describe('AuthService.validarToken', () => {
    const auth = new AuthService(new ConfigService({
        LARAVEL_API_URL: 'https://auth.example.test/api/',
        TILK_SERVICE_KEY: 'test-service-key',
    }));

    afterEach(() => vi.unstubAllGlobals());

    it.each([[401, 401], [403, 503]])(
        'maps a Laravel %i to a Nest %i',
        async (upstreamStatus, status) => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {
                status: upstreamStatus,
            })));

            await expect(auth.validarToken('test-token')).rejects.toMatchObject({ status });
        },
    );

    it('returns the identity confirmed by Laravel', async () => {
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            success: true,
            valid: true,
            data: { id: '42', usuario: 'admin' },
        }));
        vi.stubGlobal('fetch', fetchMock);

        await expect(auth.validarToken('test-token')).resolves.toEqual({ id: 42, usuario: 'admin' });
        expect(fetchMock).toHaveBeenCalledWith('https://auth.example.test/api/auth/validar-token',
            expect.objectContaining({ headers: expect.objectContaining({
                Authorization: 'Bearer test-token',
                'X-Tilk-Service-Key': 'test-service-key',
            }) }),
        );
    });
});
