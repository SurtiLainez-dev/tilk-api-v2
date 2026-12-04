import { BadRequestException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';

export interface SesionGarantia {
    cliente: string;
    codigo: string;
    exp: number;
}

export interface EvidenciaConfirmada {
    codigo: string;
    key: string;
    nombre: string;
    mime: string;
    size: number;
    exp: number;
}

const articulosDeVenta = `
    FROM ventas v
    JOIN facturas_contados fc ON fc.venta_id = v.id
    JOIN articulos a ON a.id = fc.articulo_id
`;

@Injectable()
export class GarantiasPublicasService {
    private readonly logger = new Logger(GarantiasPublicasService.name);

    constructor(private readonly db: DataSource) {}

    private firma(payload: string) {
        const secret = process.env.WEB_GARANTIAS_SECRET;
        if (!secret || secret.length < 32) throw new ServiceUnavailableException('La garantía en línea no está disponible.');
        return createHmac('sha256', secret).update(payload).digest();
    }

    emitir(tipo: string, data: { exp: number }) {
        const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
        return payload + '.' + this.firma(tipo + ':' + payload).toString('base64url');
    }

    verificar<T extends { exp: number }>(tipo: string, token?: string): T {
        if (!token || token.length > 4096 || !/^[\w-]+\.[\w-]+$/.test(token)) {
            throw new ForbiddenException('La sesión de garantía no es válida.');
        }
        const [payload, signature] = token.split('.');
        const actual = Buffer.from(signature, 'base64url');
        const esperada = this.firma(tipo + ':' + payload);
        if (actual.length !== esperada.length || !timingSafeEqual(actual, esperada)) {
            throw new ForbiddenException('La sesión de garantía no es válida.');
        }
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as T;
        if (data.exp <= Date.now()) throw new ForbiddenException('La sesión venció. Verifica tus datos nuevamente.');
        return data;
    }

    async consultar(identidad: unknown, nacimiento: unknown, captcha: unknown) {
        const consulta = randomBytes(6).toString('hex');
        this.logger.log(`[consulta=${consulta}] Solicitud recibida. identidad=${typeof identidad === 'string'} nacimiento=${typeof nacimiento === 'string'} captcha=${typeof captcha === 'string' && captcha.length > 0}`);
        if (typeof identidad !== 'string' || !/^[0-9 -]{13,19}$/.test(identidad)
            || typeof nacimiento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(nacimiento)
            || typeof captcha !== 'string' || !captcha || captcha.length > 4096) {
            throw new BadRequestException('Completa tu identidad y fecha de nacimiento.');
        }
        const dni = identidad.replace(/[- ]/g, '');
        const fecha = new Date(nacimiento);
        if (dni.length !== 13 || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== nacimiento || fecha >= new Date()) {
            throw new BadRequestException('Revisa tu identidad y fecha de nacimiento.');
        }

        const secret = process.env.WEB_RECAPTCHA_SECRET;
        const hosts = process.env.WEB_RECAPTCHA_HOSTS || 'surtilainez.com,www.surtilainez.com';
        if (!secret) {
            this.logger.error(`[consulta=${consulta}] Falta WEB_RECAPTCHA_SECRET.`);
            throw new ServiceUnavailableException('La validación de seguridad no está configurada.');
        }
        const verificacion = await fetch('https://www.google.com/recaptcha/api/siteverify', {
            method: 'POST',
            body: new URLSearchParams({ secret, response: captcha }),
            signal: AbortSignal.timeout(8000),
        }).then(async response => {
            if (response.ok) return response.json();
            this.logger.warn(`[consulta=${consulta}] siteverify devolvió HTTP ${response.status}.`);
            return null;
        }).catch(error => {
            this.logger.warn(`[consulta=${consulta}] siteverify no disponible: ${error instanceof Error ? error.name : 'error desconocido'}.`);
            return null;
        });
        if (!verificacion) throw new ServiceUnavailableException('No fue posible verificar reCAPTCHA. Intenta nuevamente.');
        const accionValida = verificacion.action === 'garantia_consulta';
        const hostValido = hosts.split(',').map(host => host.trim()).includes(verificacion.hostname);
        const score = typeof verificacion.score === 'number' ? verificacion.score : null;
        if (!verificacion.success || !accionValida || score === null || score < 0.5 || !hostValido) {
            const codigos = Array.isArray(verificacion['error-codes'])
                ? verificacion['error-codes'].filter((codigo: unknown) =>
                    typeof codigo === 'string' && /^[a-z-]{1,40}$/.test(codigo))
                : [];
            const hostname = typeof verificacion.hostname === 'string' && /^[a-z0-9.:-]{1,253}$/i.test(verificacion.hostname)
                ? verificacion.hostname : null;
            this.logger.warn(`[consulta=${consulta}] reCAPTCHA rechazado ${JSON.stringify({
                googleAcepto: verificacion.success === true, codigos, hostname, hostValido, accionValida, score, minimo: 0.5,
            })}`);
            throw new ForbiddenException('La validación de seguridad no se completó. Intenta nuevamente.');
        }
        this.logger.log(`[consulta=${consulta}] reCAPTCHA aceptado. score=${score}`);

        const dniFormateado = dni.slice(0, 4) + '-' + dni.slice(4, 8) + '-' + dni.slice(8);
        const clientes = await this.db.query(
            'SELECT CAST(id AS CHAR) id FROM clientes WHERE identidad IN (?, ?) AND fecha_nacimiento = ? LIMIT 2',
            [dni, dniFormateado, nacimiento],
        );
        if (clientes.length !== 1) {
            this.logger.warn(`[consulta=${consulta}] La identificación no produjo una coincidencia única.`);
            throw new ForbiddenException('No pudimos verificar los datos ingresados.');
        }
        const cliente = clientes[0].id;
        const rows = await this.db.query(`
            SELECT CAST(v.id AS CHAR) cuentaId, v.cod cuenta,
                   CAST(fc.id AS CHAR) id, a.nombre_articulo nombre, a.modelo, fc.cantidad,
                   m.nombre marca, NULLIF(TRIM(ra.serie_fabricante), '') serie_fabricante,
                   COALESCE(NULLIF(TRIM(ra.color), ''), (
                       SELECT NULLIF(TRIM(moto.color), '')
                       FROM motocicletas moto
                       WHERE moto.remision_articulo_id = ra.id AND TRIM(moto.color) <> ''
                       ORDER BY moto.id DESC LIMIT 1
                   )) color
            ${articulosDeVenta}
            LEFT JOIN marcas m ON m.id = a.marca_id
            LEFT JOIN remision_articulos ra ON ra.id = fc.remision_articulo_id
            WHERE v.cliente_id = ?
            ORDER BY v.id DESC, fc.id
        `, [cliente]);
        const cuentas = new Map<string, { id: string; codigo: string; articulos: unknown[] }>();
        for (const { cuentaId, cuenta, ...articulo } of rows) {
            const grupo = cuentas.get(cuentaId) ?? { id: cuentaId, codigo: cuenta, articulos: [] as unknown[] };
            grupo.articulos.push(articulo);
            cuentas.set(cuentaId, grupo);
        }
        const sesion: SesionGarantia = {
            cliente, codigo: 'W' + randomBytes(7).toString('hex'), exp: Date.now() + 2 * 60 * 60_000,
        };
        const token = this.emitir('sesion', sesion);
        this.logger.log(`[consulta=${consulta}] Consulta completada. cuentas=${cuentas.size}`);
        return { sesion: token, cuentas: [...cuentas.values()] };
    }

    async finalizar(sesion: SesionGarantia, cuenta: unknown, articulo: unknown, problema: unknown, tokens: unknown) {
        if (typeof cuenta !== 'string' || !/^\d{1,20}$/.test(cuenta)
            || typeof articulo !== 'string' || !/^\d{1,20}$/.test(articulo)
            || typeof problema !== 'string' || !problema.trim() || problema.trim().length > 400
            || !Array.isArray(tokens) || !tokens.length || tokens.length > 5 || tokens.some(token => typeof token !== 'string')) {
            throw new BadRequestException('Revisa la cuenta, el artículo, el problema y los archivos adjuntos.');
        }
        const evidencias = tokens.map(token => this.verificar<EvidenciaConfirmada>('evidencia', token));
        if (evidencias.some(item => item.codigo !== sesion.codigo) || new Set(evidencias.map(item => item.key)).size !== evidencias.length) {
            throw new ForbiddenException('Los archivos no pertenecen a esta solicitud.');
        }

        return this.db.transaction(async manager => {
            await manager.query('SELECT id FROM clientes WHERE id = ? FOR UPDATE', [sesion.cliente]);
            const [existente] = await manager.query(`
                SELECT fg.id, fg.comentario_cliente problema, v.cod cuenta, a.nombre_articulo articulo
                FROM ficha_garantias fg JOIN ventas v ON v.id = fg.venta_id
                LEFT JOIN remision_articulos ra ON ra.id = fg.articulo_id
                LEFT JOIN articulos a ON a.id = ra.articulo_id
                WHERE fg.cod = ? AND v.cliente_id = ?
            `, [sesion.codigo, sesion.cliente]);
            if (existente) {
                const archivos = await manager.query(
                    'SELECT nombre_original nombre FROM ficha_garantia_archivos WHERE ficha_garantia_id = ? ORDER BY id',
                    [existente.id],
                );
                return { codigo: sesion.codigo, cuenta: existente.cuenta, articulo: existente.articulo, problema: existente.problema, archivos };
            }
            const [item] = await manager.query(`
                SELECT v.cod cuenta, v.sucursal_id, ra.id remisionArticuloId, a.nombre_articulo articulo
                ${articulosDeVenta}
                LEFT JOIN remision_articulos ra ON ra.id = fc.remision_articulo_id AND ra.articulo_id = fc.articulo_id
                WHERE v.cliente_id = ? AND v.id = ? AND fc.id = ?
            `, [sesion.cliente, cuenta, articulo]);
            if (!item) throw new BadRequestException('El artículo no pertenece a la cuenta seleccionada.');
            if (!item.remisionArticuloId) {
                throw new BadRequestException('El artículo no tiene una remisión asociada a la venta. Comunícate con servicio al cliente para registrar la garantía.');
            }

            const ficha = await manager.query(`
                INSERT INTO ficha_garantias (cod, origen, sucursal_id, venta_id, articulo_id, comentario_cliente, estado, created_at, updated_at)
                VALUES (?, 'CLIENTE', ?, ?, ?, ?, 'Pendiente', NOW(), NOW())
            `, [sesion.codigo, item.sucursal_id, cuenta, item.remisionArticuloId, problema.trim()]);
            for (const archivo of evidencias) {
                await manager.query(`
                    INSERT INTO ficha_garantia_archivos
                        (ficha_garantia_id, nombre_original, url, mime_type, tipo, size_bytes, is_publico, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, 0, NOW(), NOW())
                `, [
                    ficha.insertId, archivo.nombre, archivo.key, archivo.mime,
                    archivo.mime.startsWith('video/') ? 'video' : 'imagen', archivo.size,
                ]);
            }
            return {
                codigo: sesion.codigo, cuenta: item.cuenta, articulo: item.articulo,
                problema: problema.trim(), archivos: evidencias.map(({ nombre }) => ({ nombre })),
            };
        });
    }
}
