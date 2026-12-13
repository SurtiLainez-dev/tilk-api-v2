import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import type { SpacesService } from '../spaces/spaces.service.js';
import { exigir } from './inventario.js';
import type { Datos } from './flujo.js';

export const parteBytes = 5 * 1024 * 1024;
interface Sesion {
  autor: string;
  id: string;
  linea: string;
  ruta: string;
  upload: string;
  bytes: number;
  mime: string;
  vence: number;
}
function firmar(payload: string) {
  return createHmac('sha256', process.env.DO_SPACES_SECRET!)
    .update('tilk/traslado/video/v1:' + payload)
    .digest();
}
export function leerVideo(token: unknown, autor: string, id: string) {
  exigir(
    typeof token === 'string' && token.length < 4096,
    'Falta la sesión del video',
  );
  const [p, f] = token.split('.');
  const firma = Buffer.from(f || '', 'base64url');
  exigir(
    firma.length === 32 && timingSafeEqual(firmar(p), firma),
    'Sesión inválida',
  );
  const s: Sesion = JSON.parse(Buffer.from(p, 'base64url').toString());
  exigir(
    s.autor === autor && s.id === id && s.vence > Date.now(),
    'Sesión vencida o de otro traslado',
  );
  return s;
}
export async function iniciarVideo(
  spaces: SpacesService,
  autor: string,
  id: string,
  linea: string,
  d: Datos,
) {
  const { bytes, mime } = d;
  exigir(
    typeof bytes === 'number' &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= 200 * 1024 * 1024,
    'El máximo por video es 200 MB',
  );
  exigir(
    typeof mime === 'string' &&
      ['video/mp4', 'video/quicktime', 'video/webm'].includes(mime),
    'Selecciona un video MP4, MOV o WebM',
  );
  const ruta = 'traslados/' + id + '/' + randomUUID();
  const { UploadId } = await spaces
    .getCliente()
    .send(
      new CreateMultipartUploadCommand({
        Bucket: spaces.getBucket(),
        Key: ruta,
        ContentType: mime,
        ACL: 'private',
      }),
    );
  exigir(UploadId, 'No se pudo preparar el video');
  const s: Sesion = {
    autor,
    id,
    linea,
    ruta,
    upload: UploadId,
    bytes,
    mime,
    vence: Date.now() + 4 * 3600000,
  };
  const p = Buffer.from(JSON.stringify(s)).toString('base64url');
  return { token: p + '.' + firmar(p).toString('base64url'), parteBytes };
}
function destino(spaces: SpacesService, s: Sesion) {
  return { Bucket: spaces.getBucket(), Key: s.ruta, UploadId: s.upload };
}
export async function parteVideo(
  spaces: SpacesService,
  s: Sesion,
  numero: number,
  file?: Express.Multer.File,
) {
  const size = Math.min(parteBytes, s.bytes - (numero - 1) * parteBytes);
  exigir(
    Number.isSafeInteger(numero) &&
      numero >= 1 &&
      size > 0 &&
      file?.size === size,
    'Tamaño de fragmento inválido',
  );
  if (numero === 1)
    exigir(
      s.mime === 'video/webm'
        ? file.buffer.subarray(0, 4).toString('hex') === '1a45dfa3'
        : ['ftyp', 'moov', 'wide', 'mdat', 'free'].includes(
            file.buffer.toString('ascii', 4, 8),
          ),
      'El archivo no coincide con el formato de video',
    );
  await spaces
    .getCliente()
    .send(
      new UploadPartCommand({
        ...destino(spaces, s),
        PartNumber: numero,
        Body: file.buffer,
      }),
    );
  return { numero };
}
export async function completarVideo(spaces: SpacesService, s: Sesion) {
  const cliente = spaces.getCliente(),
    target = destino(spaces, s);
  const { Parts } = await cliente.send(new ListPartsCommand(target));
  exigir(
    Parts?.length === Math.ceil(s.bytes / parteBytes) &&
      Parts.every(
        (p, i) =>
          p.ETag &&
          p.PartNumber === i + 1 &&
          p.Size === Math.min(parteBytes, s.bytes - i * parteBytes),
      ),
    'El video está incompleto',
  );
  await cliente.send(
    new CompleteMultipartUploadCommand({
      ...target,
      MultipartUpload: {
        Parts: Parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })),
      },
    }),
  );
}
export async function cancelarVideo(spaces: SpacesService, s: Sesion) {
  await spaces
    .getCliente()
    .send(new AbortMultipartUploadCommand(destino(spaces, s)));
  return { cancelado: true };
}
