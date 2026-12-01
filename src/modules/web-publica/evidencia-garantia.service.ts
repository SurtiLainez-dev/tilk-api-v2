import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { CompleteMultipartUploadCommand, CreateMultipartUploadCommand, HeadObjectCommand, ListPartsCommand, UploadPartCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { SpacesService } from '../spaces/spaces.service.js';
import { GarantiasPublicasService, type EvidenciaConfirmada, type SesionGarantia } from './garantias-publicas.service.js';

export const PARTE_BYTES = 5 * 1024 * 1024;
const tipos = new Map([
    ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
    ['video/mp4', 'mp4'], ['video/quicktime', 'mov'], ['video/webm', 'webm'],
]);

function formatoValido(buffer: Buffer, mime: string) {
    const texto = (inicio: number, fin: number) => buffer.toString('ascii', inicio, fin);
    switch (mime) {
        case 'image/jpeg': return buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
        case 'image/png': return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        case 'image/webp': return texto(0, 4) === 'RIFF' && texto(8, 12) === 'WEBP';
        case 'video/webm': return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
        case 'video/mp4':
        case 'video/quicktime': return ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(texto(4, 8));
        default: return false;
    }
}

interface Subida extends EvidenciaConfirmada {
    uploadId: string;
}

@Injectable()
export class EvidenciaGarantiaService {
    constructor(private readonly spaces: SpacesService, private readonly garantias: GarantiasPublicasService) {}

    async iniciar(sesion: SesionGarantia, nombre: unknown, mime: unknown, size: unknown) {
        const extension = typeof mime === 'string' ? tipos.get(mime) : undefined;
        if (typeof nombre !== 'string' || !nombre.trim() || nombre.length > 255
            || typeof mime !== 'string' || !extension
            || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1
            || size > (mime.startsWith('video/') ? 200 : 15) * 1024 * 1024) {
            throw new BadRequestException('Selecciona una imagen de hasta 15 MB o un video de hasta 200 MB en un formato compatible.');
        }
        const key = 'fichas-garantias/web/' + sesion.codigo + '/' + randomUUID() + '.' + extension;
        const { UploadId } = await this.spaces.getCliente().send(new CreateMultipartUploadCommand({
            Bucket: this.spaces.getBucket(), Key: key, ContentType: mime,
        }));
        if (!UploadId) throw new ConflictException('No fue posible iniciar la subida.');
        const subida: Subida = { codigo: sesion.codigo, exp: sesion.exp, key, nombre, mime, size, uploadId: UploadId };
        return { subida: this.garantias.emitir('subida', subida), parteBytes: PARTE_BYTES };
    }

    private verificar(sesion: SesionGarantia, token: string) {
        const subida = this.garantias.verificar<Subida>('subida', token);
        if (subida.codigo !== sesion.codigo) throw new ForbiddenException('La subida no pertenece a esta solicitud.');
        return subida;
    }

    async parte(sesion: SesionGarantia, token: string, numero: number, archivo?: Express.Multer.File) {
        const subida = this.verificar(sesion, token);
        const restante = subida.size - (numero - 1) * PARTE_BYTES;
        if (!Number.isInteger(numero) || numero < 1 || restante < 1 || archivo?.size !== Math.min(PARTE_BYTES, restante)) {
            throw new BadRequestException('La parte del archivo tiene un tamaño inválido.');
        }
        if (numero === 1 && !formatoValido(archivo.buffer, subida.mime)) {
            throw new BadRequestException('El contenido del archivo no coincide con el formato seleccionado.');
        }
        await this.spaces.getCliente().send(new UploadPartCommand({
            Bucket: this.spaces.getBucket(), Key: subida.key, UploadId: subida.uploadId,
            PartNumber: numero, Body: archivo.buffer, ContentLength: archivo.size,
        }));
        return { ok: true };
    }

    async completar(sesion: SesionGarantia, token: string) {
        const subida = this.verificar(sesion, token);
        const cliente = this.spaces.getCliente();
        const objeto = { Bucket: this.spaces.getBucket(), Key: subida.key };
        const multipart = { ...objeto, UploadId: subida.uploadId };

        try {
            const { Parts = [] } = await cliente.send(new ListPartsCommand(multipart));
            const cantidad = Math.ceil(subida.size / PARTE_BYTES);
            const partes = Parts.sort((a, b) => a.PartNumber! - b.PartNumber!);
            if (partes.length !== cantidad || partes.some((parte, i) =>
                parte.PartNumber !== i + 1 || !parte.ETag || parte.Size !== Math.min(PARTE_BYTES, subida.size - i * PARTE_BYTES))) {
                throw new ConflictException('Faltan partes por cargar.');
            }
            await cliente.send(new CompleteMultipartUploadCommand({
                ...multipart, MultipartUpload: { Parts: partes.map(({ ETag, PartNumber }) => ({ ETag, PartNumber })) },
            }));
        } catch (error) {
            // Spaces elimina la sesión multipart al completar. HEAD permite confirmar un reintento.
            if (!(error instanceof Error) || error.name !== 'NoSuchUpload') throw error;
        }
        const confirmado = await cliente.send(new HeadObjectCommand(objeto));
        if (confirmado.ContentLength !== subida.size || confirmado.ContentType !== subida.mime) {
            throw new ConflictException('No fue posible confirmar el archivo.');
        }
        const { uploadId, ...evidencia } = subida;
        return { ok: true, evidencia: this.garantias.emitir('evidencia', evidencia) };
    }
}
