import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

@Injectable()
export class TilkSignerService {
    constructor(private readonly config: ConfigService) {}

    async firmar(csr: string, uuid: string, dias: number): Promise<string> {
        const directorio = this.config.get<string>('TILK_SIGNER_CA_DIR');
        if (!directorio || !isAbsolute(directorio)) {
            throw new ServiceUnavailableException('Configura un directorio persistente para la autoridad certificadora de pruebas.');
        }
        try {
            await mkdir(directorio, { recursive: true, mode: 0o700 });
            const temporal = await mkdtemp(join(directorio, '.firma-'));
            const extensions = join(temporal, 'ext.cnf');
            const claveNueva = join(temporal, 'ca.key');
            const bundleNuevo = join(temporal, 'ca.pem');
            try {
                const autoridad = join(directorio, 'tilk-ca.pem');
                await this.prepararAutoridad(autoridad, claveNueva, bundleNuevo);
                const ca = new X509Certificate(await readFile(autoridad));
                if (!ca.ca || Date.parse(ca.validTo) <= Date.now() + dias * 86400000) {
                    throw new Error('Autoridad certificadora vencida o inválida.');
                }
                await writeFile(extensions, [
                    'basicConstraints=critical,CA:FALSE',
                    'keyUsage=critical,digitalSignature',
                    'extendedKeyUsage=clientAuth',
                    `subjectAltName=URI:urn:tilk:dispositivo:${uuid}`,
                ].join('\n') + '\n', { mode: 0o600 });
                return await this.openssl([
                    'x509', '-req', '-CA', autoridad, '-CAkey', autoridad,
                    '-set_serial', '0x' + randomBytes(19).toString('hex'),
                    '-days', String(dias), '-sha256', '-subj', '/CN=' + uuid,
                    '-extfile', extensions,
                ], csr);
            } finally {
                await Promise.allSettled([extensions, claveNueva, bundleNuevo].map(archivo => unlink(archivo)));
                await rmdir(temporal);
            }
        } catch {
            throw new ServiceUnavailableException('El firmador interno no pudo emitir el certificado. Revisa la autoridad y los permisos del directorio.');
        }
    }

    private async prepararAutoridad(autoridad: string, clave: string, provisional: string) {
        try {
            await readFile(autoridad);
            return;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        const certificado = await this.openssl([
            'req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
            '-noenc', '-keyout', clave, '-days', '3650', '-sha256', '-subj', '/CN=Tilk Dispositivos CA de Pruebas',
            '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
            '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
        ]);
        await writeFile(provisional, certificado.trim() + '\n' + await readFile(clave, 'utf8'), { flag: 'wx', mode: 0o600 });
        try {
            await link(provisional, autoridad);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
    }

    private openssl(args: string[], entrada = ''): Promise<string> {
        return new Promise((resolve, reject) => {
            const proc = spawn('openssl', args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
            const timeout = setTimeout(() => proc.kill(), 8000);
            let salida = '';
            proc.stdout.setEncoding('utf8').on('data', chunk => { salida += chunk; });
            proc.stdin.on('error', () => {});
            proc.once('error', error => { clearTimeout(timeout); reject(error); });
            proc.once('close', codigo => {
                clearTimeout(timeout);
                if (codigo === 0 && salida.includes('-----BEGIN CERTIFICATE-----')) resolve(salida);
                else reject(new Error('OpenSSL no generó el certificado.'));
            });
            proc.stdin.end(entrada);
        });
    }
}
