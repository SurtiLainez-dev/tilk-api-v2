import { createHash, webcrypto } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { BrowserEnrollmentService } from './browser-enrollment.service.js';

const origin = 'https://tilk.example.test';
const id = 'db9bbb9b-53bb-4f94-bb9f-073b679c58cb';
const reto = Buffer.alloc(32, 5).toString('base64url');

async function credential() {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const clave_publica = Buffer.from(await webcrypto.subtle.exportKey('spki', pair.publicKey)).toString('base64url');
    const sign = async (url: string) => Buffer.from(await webcrypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey,
        Buffer.from(JSON.stringify(['tilk-acceso-v1', url, id, reto])),
    )).toString('base64url');
    return { clave_publica, sign };
}

function setup() {
    const query = vi.fn();
    const config = { get: () => origin } as unknown as ConfigService;
    return { query, service: new BrowserEnrollmentService({ query } as unknown as DataSource, config) };
}

describe('inscripción de navegador TILK', () => {
    it('comprueba la firma real de Web Crypto y consume el reto una vez', async () => {
        const { query, service } = setup();
        const { clave_publica, sign } = await credential();
        query.mockResolvedValueOnce([{ user_id: '2', clave_publica }])
            .mockResolvedValueOnce({ affectedRows: 1 }).mockResolvedValueOnce([]);
        const signature = await sign(origin);
        await expect(service.prove(origin, id, reto, signature)).resolves.toEqual({ userId: 2 });
        expect(query.mock.calls[1][1]).toEqual([createHash('sha256').update(reto).digest('hex'), id]);
        await expect(service.prove(origin, id, reto, signature)).rejects.toMatchObject({ status: 403 });
    });

    it('rechaza una firma hecha para otro origen', async () => {
        const { query, service } = setup();
        const { clave_publica, sign } = await credential();
        query.mockResolvedValueOnce([{ user_id: '2', clave_publica }]);
        await expect(service.prove(origin, id, reto, await sign('https://otro.example.test')))
            .rejects.toMatchObject({ status: 403 });
        expect(query).toHaveBeenCalledTimes(1);
    });

    it('rechaza una sesión que no pertenece al navegador presentado', async () => {
        const { query, service } = setup();
        query.mockResolvedValueOnce([]);
        await expect(service.assertBound(id, 'token-de-prueba')).rejects.toMatchObject({ status: 401 });
        expect(query.mock.calls[0][1]).toEqual([createHash('sha256').update('token-de-prueba').digest('hex'), id]);
    });
});
