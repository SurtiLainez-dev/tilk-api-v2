import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { PermisosService } from '../../../common/permisos/permisos.service.js';

export type Partida = {
    slug: string;
    correlativo: string;
    fecha: string;
    concepto: string;
    sucursal: string | null;
    modulo: string;
    tipo_operacion: string;
    referencia: string;
    estado: 'CONTABILIZADA' | 'REVERTIDA';
    total_debe: string;
    total_haber: string;
    original: string | null;
    usuario: string;
};

export type Linea = {
    linea: number;
    codigo: string;
    cuenta: string;
    descripcion: string | null;
    sucursal: string | null;
    debe: string;
    haber: string;
};

type Rango = { desde: string; hasta: string };
type Documento = { slug: string } | Rango;
type Enlace = { usuario: string; empresa: string; expira: number; documento: Documento };

const CABECERA = `SELECT p.slug, p.correlativo, DATE_FORMAT(p.fecha, '%Y-%m-%d') fecha,
    p.concepto, s.nombre sucursal, p.modulo, p.tipo_operacion, p.referencia, p.estado,
    CAST(p.total_debe AS CHAR) total_debe, CAST(p.total_haber AS CHAR) total_haber,
    o.correlativo original, u.usuario
    FROM tk2_ct_partidas p
    LEFT JOIN sucursals s ON s.id = p.sucursal_id
    LEFT JOIN tk2_ct_partidas o ON o.id = p.partida_original_id AND o.empresa_id = p.empresa_id
    JOIN users u ON u.id = p.created_by`;

@Injectable()
export class PartidasService {
    private readonly enlaces = new Map<string, Enlace>();

    constructor(private readonly db: DataSource, private readonly permisos: PermisosService) {}

    private async empresa(usuario: string): Promise<string> {
        await this.permisos.verificarAccesoModulo(usuario, 'contabilidad');
        const [fila] = await this.db.query(
            'SELECT CAST(datos_empresa_id AS CHAR) empresa FROM users WHERE id = ? AND estado = 1', [usuario],
        );
        if (!fila?.empresa || fila.empresa === '0') throw new ForbiddenException('El usuario no tiene una empresa asignada.');
        return fila.empresa;
    }

    private validarRango(desde: string, hasta: string) {
        for (const valor of [desde, hasta]) {
            const fecha = new Date(valor + 'T00:00:00Z');
            if (valor < '1000-01-01' || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor) {
                throw new BadRequestException('Fecha de consulta inválida.');
            }
        }
        if (desde > hasta) throw new BadRequestException('La fecha inicial debe ser anterior o igual a la final.');
    }

    async listar(usuario: string, desde: string, hasta: string, pagina: number, diario = false) {
        const empresa = await this.empresa(usuario);
        this.validarRango(desde, hasta);
        const limite = 25;
        const filas: Partida[] = await this.db.query(
            `${CABECERA} WHERE p.empresa_id = ? AND p.fecha BETWEEN ? AND ?
             ORDER BY p.fecha DESC, p.id DESC LIMIT ? OFFSET ?`,
            [empresa, desde, hasta, limite + 1, (pagina - 1) * limite],
        );
        const partidas = filas.slice(0, limite);
        const items = diario && partidas.length ? await this.agregarMovimientos(empresa, partidas) : partidas;
        return { items, pagina, hay_mas: filas.length > limite };
    }

    private async cabecera(empresa: string, slug: string): Promise<Partida> {
        const [partida] = await this.db.query(`${CABECERA} WHERE p.empresa_id = ? AND p.slug = ?`, [empresa, slug]);
        if (!partida) throw new NotFoundException('Partida contable no encontrada.');
        return partida;
    }

    private async agregarMovimientos(empresa: string, partidas: Partida[], maximo?: number) {
        const slugs = partidas.map(partida => partida.slug);
        const filas: Array<Linea & { slug: string }> = await this.db.query(
            `SELECT p.slug, m.linea, c.codigo, c.nombre cuenta, m.descripcion, s.nombre sucursal,
                    CAST(m.debe AS CHAR) debe, CAST(m.haber AS CHAR) haber
             FROM tk2_ct_partidas p JOIN tk2_ct_movimientos m ON m.empresa_id = p.empresa_id AND m.partida_id = p.id
             JOIN tk2_ct_cuentas c ON c.empresa_id = m.empresa_id AND c.id = m.cuenta_id
             LEFT JOIN sucursals s ON s.id = m.sucursal_id
             WHERE p.empresa_id = ? AND p.slug IN (${slugs.map(() => '?').join(',')})
             ORDER BY p.id, m.linea ${maximo ? 'LIMIT ?' : ''}`,
            maximo ? [empresa, ...slugs, maximo + 1] : [empresa, ...slugs],
        );
        if (maximo && filas.length > maximo) {
            throw new BadRequestException('El rango supera los 10,000 movimientos. Selecciona menos días para imprimir.');
        }
        const porPartida = new Map<string, Linea[]>();
        for (const { slug, ...linea } of filas) {
            const lineas = porPartida.get(slug) ?? [];
            lineas.push(linea);
            porPartida.set(slug, lineas);
        }
        return partidas.map(partida => ({ ...partida, movimientos: porPartida.get(partida.slug) ?? [] }));
    }

    private async detalleEmpresa(empresa: string, slug: string) {
        const partida = await this.cabecera(empresa, slug);
        const [detalle] = await this.agregarMovimientos(empresa, [partida]);
        return detalle;
    }

    async detalle(usuario: string, slug: string) {
        return this.detalleEmpresa(await this.empresa(usuario), slug);
    }

    async crearEnlace(usuario: string, slug: string) {
        const empresa = await this.empresa(usuario);
        await this.cabecera(empresa, slug);
        return this.registrarEnlace(usuario, empresa, { slug });
    }

    async crearEnlaceDiario(usuario: string, rango: Rango) {
        const empresa = await this.empresa(usuario);
        this.validarRango(rango.desde, rango.hasta);
        return this.registrarEnlace(usuario, empresa, rango);
    }

    private registrarEnlace(usuario: string, empresa: string, documento: Documento) {
        const ahora = Date.now();
        for (const [codigo, enlace] of this.enlaces) {
            if (enlace.expira <= ahora) this.enlaces.delete(codigo);
        }
        if (this.enlaces.size >= 1000) throw new ServiceUnavailableException('Intenta generar el enlace en unos minutos.');
        const codigo = randomBytes(16).toString('base64url');
        this.enlaces.set(codigo, { usuario, empresa, documento, expira: ahora + 300_000 });
        return { ruta: '/p/' + codigo };
    }

    async desdeEnlace(codigo: string) {
        const enlace = this.enlaces.get(codigo);
        if (!enlace || enlace.expira <= Date.now()) {
            this.enlaces.delete(codigo);
            throw new NotFoundException('El enlace expiró. Genera otro desde Tilk.');
        }
        if (await this.empresa(enlace.usuario) !== enlace.empresa) throw new NotFoundException('Documento no disponible.');
        const { documento, empresa } = enlace;
        if ('slug' in documento) {
            return { tipo: 'partida' as const, partida: await this.detalleEmpresa(empresa, documento.slug) };
        }
        const { desde, hasta } = documento;
        const partidas: Partida[] = await this.db.query(
            `${CABECERA} WHERE p.empresa_id = ? AND p.fecha BETWEEN ? AND ?
             ORDER BY p.fecha, p.id LIMIT 1001`, [empresa, desde, hasta],
        );
        if (partidas.length > 1000) {
            throw new BadRequestException('El rango supera las 1,000 partidas. Selecciona menos días para imprimir.');
        }
        const items = partidas.length ? await this.agregarMovimientos(empresa, partidas, 10_000) : [];
        return { tipo: 'diario' as const, desde, hasta, items };
    }
}
