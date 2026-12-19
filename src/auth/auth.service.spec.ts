import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

describe('AuthService.validarToken', () => {
    const auth = new AuthService(new ConfigService({
        LARAVEL_API_URL: 'https://auth.example.test/api/',
        TILK_SERVICE_KEY: 'test-service-key',
    }));

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('shares only concurrent checks for the same token and retries after rejection', async () => {
        const request = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
        vi.stubGlobal('fetch', request);
        const results = await Promise.allSettled([
            auth.validarToken('first'), auth.validarToken('first'), auth.validarToken('second'),
        ]);
        expect(results.map(r => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
        expect(request).toHaveBeenCalledTimes(2);
        await expect(auth.validarToken('first')).rejects.toMatchObject({ status: 401 });
        expect(request).toHaveBeenCalledTimes(3);
    });

    it.each([['1000', 1000], ['15000', 15000], ['999', 5000], ['15001', 5000], ['bad', 5000]])(
        'uses the bounded Laravel timeout for %s',
        async (configured, expected) => {
            const service = new AuthService(new ConfigService({
                LARAVEL_API_URL: 'https://auth.example.test/api/',
                TILK_SERVICE_KEY: 'test-service-key',
                LARAVEL_TOKEN_TIMEOUT_MS: configured,
            }));
            const timeout = vi.spyOn(AbortSignal, 'timeout');
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
            await expect(service.validarToken('first')).rejects.toMatchObject({ status: 401 });
            expect(timeout).toHaveBeenCalledWith(expected);
        },
    );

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
