import { it, expect, vi } from 'vitest';
import {
  iniciarVideo,
  leerVideo,
  parteVideo,
  parteBytes,
  completarVideo,
  cancelarVideo,
} from './videos.js';
import type { SpacesService } from '../spaces/spaces.service.js';

it('vincula el video al conductor, traslado y línea y solo confirma las partes completas', async () => {
  vi.stubEnv('DO_SPACES_SECRET', 'solo-pruebas');
  try {
    const parts = [{ PartNumber: 1, Size: parteBytes, ETag: 'a' }];
    const send = vi.fn(async (_: unknown) => ({
      UploadId: 'test',
      Parts: parts,
    }));
    const spaces = {
      getBucket: () => 'pruebas',
      getCliente: () => ({ send }),
    } as unknown as SpacesService;
    const { token } = await iniciarVideo(spaces, '4', '6', '7', {
      mime: 'video/mp4',
      bytes: parteBytes + 20,
    });
    expect(() => leerVideo(token, '4', '8')).toThrow();
    expect(() => leerVideo(token, '5', '6')).toThrow();
    expect(() => leerVideo('a' + token, '4', '6')).toThrow();
    const sesion = leerVideo(token, '4', '6');
    expect(sesion.linea).toBe('7');
    const file = {
      size: parteBytes,
      buffer: Buffer.alloc(parteBytes),
    } as Express.Multer.File;
    await expect(parteVideo(spaces, sesion, 1, file)).rejects.toThrow();
    file.buffer.write('ftyp', 4);
    await parteVideo(spaces, sesion, 1, file);
    await expect(parteVideo(spaces, sesion, 2, file)).rejects.toThrow();
    await expect(completarVideo(spaces, sesion)).rejects.toThrow();
    parts.push({ PartNumber: 2, Size: 20, ETag: 'b' });
    await completarVideo(spaces, sesion);
    expect(send.mock.lastCall?.[0]).toMatchObject({
      input: {
        MultipartUpload: {
          Parts: [
            { PartNumber: 1, ETag: 'a' },
            { PartNumber: 2, ETag: 'b' },
          ],
        },
      },
    });
    await cancelarVideo(spaces, sesion);
    expect(send.mock.lastCall?.[0]?.constructor.name).toBe(
      'AbortMultipartUploadCommand',
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
