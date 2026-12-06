import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { NotaCreditoClientes, NotaCreditoModalidad, NotaCreditoOrigen } from '../../database/entities/index.js';
import { NotasCreditoContadoresService } from '../notas-credito-clientes/notas-credito-contadores.service.js';
import { SpacesService } from '../spaces/spaces.service.js';

export const PREFIJO_DEPOSITOS = 'depositos-clientes/';
const tipoNotaDeposito = '12';
const tipoHistorialDeposito = 8;
const columnaMotivo = 'd.motivo_rechazo';
const columnas = `
    SELECT CAST(d.id AS CHAR) AS id, c.slug AS cliente_slug,
           TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)) AS cliente,
           DATE_FORMAT(d.fecha_deposito, '%Y-%m-%d') AS fecha_deposito,
           DATE_FORMAT(d.fecha_revisado, '%Y-%m-%d') AS fecha_revisado,
           d.monto, d.monto_actual, d.referencia, d.observacion, d.estado, ${columnaMotivo},
           DATE_FORMAT(d.created_at, '%Y-%m-%d %H:%i:%s') AS fecha_registro,
           u.usuario AS usuario_registro, s.nombre AS sucursal_registro,
           CAST(d.banco_id AS CHAR) AS banco_id, b.descripcion AS cuenta,
           CAST(COALESCE(d.cliente_id, v.cliente_id) AS CHAR) AS cliente_id,
           d.file
    FROM depositos_clientes d
    LEFT JOIN ventas v ON v.id = d.venta_id
    LEFT JOIN clientes c ON c.id = COALESCE(d.cliente_id, v.cliente_id)
    LEFT JOIN cuenta_bancos b ON b.id = d.banco_id
    LEFT JOIN users u ON u.id = d.user_id
    LEFT JOIN cajas ca ON ca.id = d.caja_id
    LEFT JOIN sucursals s ON s.id = ca.sucursal_id
`;

@Injectable()
export class DepositosClientesService {
    private readonly logger = new Logger(DepositosClientesService.name);

    constructor(
        private readonly db: DataSource,
        private readonly spaces: SpacesService,
        private readonly contadores: NotasCreditoContadoresService,
    ) {}

    private async consultarDepositos(condicion: string, parametros: string[]) {
        try {
            return await this.db.query(columnas + condicion, parametros);
        } catch (error) {
            if (!(error instanceof QueryFailedError) ||
                error.driverError.code !== 'ER_BAD_FIELD_ERROR' ||
                !error.message.includes("'d.motivo_rechazo'")) throw error;
            return this.db.query(columnas.replace(columnaMotivo, 'NULL AS motivo_rechazo') + condicion, parametros);
        }
    }

    private dinero(valor: unknown) {
        const texto = String(valor ?? '').trim();
        if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(texto)) throw new BadRequestException('Ingresa un monto válido de hasta dos decimales.');
        const centavos = Math.round(Number(texto) * 100);
        if (centavos <= 0) throw new BadRequestException('El monto debe ser mayor que cero.');
        return centavos;
    }

    private id(valor: unknown) {
        const texto = String(valor ?? '');
        if (!/^[1-9]\d{0,19}$/.test(texto)) throw new BadRequestException('Identificador inválido.');
        return texto;
    }

    private operacion(valor: unknown) {
        const texto = String(valor ?? '').toLowerCase();
        if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(texto)) {
            throw new BadRequestException('Identificador de operación inválido.');
        }
        return texto;
    }

    async registrar(caja: string, usuario: string, body: Record<string, string>, archivo: Buffer) {
        const hoy = fechaHonduras().fecha;
        const fecha = String(body.fecha_deposito ?? '');
        const dia = new Date(fecha + 'T00:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(dia.getTime()) ||
            dia.toISOString().slice(0, 10) !== fecha || fecha > hoy) {
            throw new BadRequestException('Indica una fecha de depósito válida que no sea futura.');
        }
        const referencia = String(body.referencia ?? '').trim();
        const observacion = String(body.observacion ?? '').trim();
        const slug = String(body.cliente_slug ?? '').trim();
        if (!referencia || referencia.length > 100 || observacion.length > 255 || !slug || slug.length > 255) {
            throw new BadRequestException('Revisa el cliente, la referencia y la observación.');
        }
        const monto = (this.dinero(body.monto) / 100).toFixed(2);
        const operacion = this.operacion(body.operacion_uuid);
        const hash = createHash('sha256').update(JSON.stringify([caja, usuario, slug, fecha, referencia, observacion, monto])).update(archivo).digest('hex');
        const key = PREFIJO_DEPOSITOS + randomUUID() + '.pdf';
        const bucket = this.spaces.getBucket();
        await this.spaces.getCliente().send(new PutObjectCommand({
            Bucket: bucket, Key: key, Body: archivo, ContentType: 'application/pdf', ACL: 'private',
        }));
        let conservar = false;
        try {
            const resultado = await this.db.transaction(async manager => {
                await manager.query('SELECT id FROM cajas WHERE id = ? FOR UPDATE', [caja]);
                const [previo] = await manager.query('SELECT CAST(id AS CHAR) AS id, operacion_hash FROM depositos_clientes WHERE operacion_uuid = ? FOR UPDATE', [operacion]);
                if (previo) {
                    if (previo.operacion_hash !== hash) throw new ConflictException('La operación ya se usó con otros datos.');
                    return { id: previo.id, nuevo: false };
                }
                const [cliente] = await manager.query('SELECT CAST(id AS CHAR) AS id FROM clientes WHERE slug = ?', [slug]);
                if (!cliente) throw new NotFoundException('Cliente no encontrado.');
                const resultado = await manager.query(`
                    INSERT INTO depositos_clientes
                    (caja_id, cliente_id, venta_id, user_id, fecha_deposito, monto, monto_actual, referencia, observacion,
                     file, estado, operacion_uuid, operacion_hash, created_at, updated_at)
                    VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `, [caja, cliente.id, usuario, fecha, monto, monto, referencia, observacion || null, key, operacion, hash]);
                await manager.query(`
                    INSERT INTO historial_cajas
                    (cajas_id, forma_pago_id, referencia, tipo_documento, recibo_id, factura_id, total, fecha, tipo, historial, created_at, updated_at)
                    VALUES (?, 3, ?, ?, NULL, NULL, 0, ?, 0, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `, [caja, 'Deposito a Cliente · ' + referencia, tipoHistorialDeposito, fechaHonduras().fecha]);
                return { id: String(resultado.insertId), nuevo: true };
            });
            conservar = resultado.nuevo;
            return { id: resultado.id };
        } finally {
            if (!conservar) {
                try {
                    await this.spaces.getCliente().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
                } catch (error) {
                    this.logger.error('No se pudo limpiar el comprobante de depósito', error);
                }
            }
        }
    }

    async listar(cliente?: string) {
        const hoy = fechaHonduras().fecha;
        const filas = await this.consultarDepositos(cliente
            ? ' WHERE c.slug = ? ORDER BY d.fecha_deposito DESC, d.id DESC'
            : ' WHERE d.fecha_deposito BETWEEN DATE_SUB(?, INTERVAL 29 DAY) AND ? ORDER BY d.fecha_deposito, d.id',
        cliente ? [cliente] : [hoy, hoy]);
        return filas.map(({ file, ...fila }: Record<string, unknown>) => ({ ...fila, tiene_archivo: Boolean(file) }));
    }

    async cuentas() {
        return this.db.query(`
            SELECT CAST(c.id AS CHAR) AS id, CONCAT_WS(' · ', c.descripcion, t.nombre, CONCAT('•••• ', RIGHT(c.num, 4))) AS nombre
            FROM cuenta_bancos c JOIN tipo_cuenta_bancos t ON t.id = c.tipo_cuenta_banco_id ORDER BY c.descripcion, c.id
        `);
    }

    async detalle(id: string) {
        const [fila] = await this.consultarDepositos(' WHERE d.id = ?', [this.id(id)]);
        if (!fila) throw new NotFoundException('Depósito no encontrado.');
        const { file, ...deposito } = fila;
        const notas = await this.db.query(`
            SELECT CAST(n.id AS CHAR) AS id, n.slug, n.codigo, n.monto, n.estado, n.saldo_disponible, v.cod AS venta
            FROM nota_credito_clientes n LEFT JOIN ventas v ON v.id = n.venta_id
            WHERE n.deposito_id = ? ORDER BY n.id
        `, [id]);
        const ventas = fila.cliente_id && Number(fila.estado) === 1 && fila.banco_id ? await this.db.query(`
            SELECT CAST(v.id AS CHAR) AS id, v.cod, v.total, v.saldo_actual, s.nombre AS sucursal,
                   NULLIF(TRIM(CONCAT_WS(' ', co.nombres, co.apellidos)), '') AS vendedor
            FROM ventas v
            LEFT JOIN sucursals s ON s.id = v.sucursal_id
            LEFT JOIN colaboradors co ON co.id = v.colaborador_id
            WHERE v.cliente_id = ? ORDER BY v.id DESC
        `, [fila.cliente_id]) : [];
        return { ...deposito, tiene_archivo: Boolean(file), notas, ventas };
    }

    async comprobante(id: string) {
        const [fila] = await this.db.query('SELECT file FROM depositos_clientes WHERE id = ?', [this.id(id)]);
        if (!fila?.file) throw new NotFoundException('Comprobante no encontrado.');
        return { url: await this.spaces.generarUrlFirmada(fila.file, 300) };
    }

    async detalleVenta(id: string, ventaId: string) {
        const [venta] = await this.db.query(`
            SELECT v.cod, v.total, v.saldo_actual, TRIM(CONCAT_WS(' ', c.nombres, c.apellidos)) AS cliente,
                   s.nombre AS sucursal, NULLIF(TRIM(CONCAT_WS(' ', co.nombres, co.apellidos)), '') AS vendedor
            FROM depositos_clientes d
            LEFT JOIN ventas anterior ON anterior.id = d.venta_id
            JOIN ventas v ON v.cliente_id = COALESCE(d.cliente_id, anterior.cliente_id)
            JOIN clientes c ON c.id = v.cliente_id
            LEFT JOIN sucursals s ON s.id = v.sucursal_id
            LEFT JOIN colaboradors co ON co.id = v.colaborador_id
            WHERE d.id = ? AND v.id = ?
        `, [this.id(id), this.id(ventaId)]);
        if (!venta) throw new NotFoundException('La cuenta no corresponde al cliente del depósito.');
        const articulos = await this.db.query(`
            SELECT CAST(f.id AS CHAR) AS id, a.nombre_articulo AS nombre, f.cantidad, f.precio, f.total
            FROM facturas_contados f JOIN articulos a ON a.id = f.articulo_id
            WHERE f.venta_id = ? ORDER BY f.id
        `, [ventaId]);
        return { ...venta, articulos };
    }

    async validar(id: string, banco: unknown, usuario: string) {
        const bancoId = this.id(banco);
        return this.db.transaction(async manager => {
            const [deposito] = await manager.query('SELECT estado, banco_id FROM depositos_clientes WHERE id = ? FOR UPDATE', [this.id(id)]);
            if (!deposito) throw new NotFoundException('Depósito no encontrado.');
            if (Number(deposito.estado) === 1 && deposito.banco_id) {
                if (String(deposito.banco_id) === bancoId) return { success: true };
                throw new ConflictException('El depósito ya se validó con otra cuenta.');
            }
            if (![0, 1].includes(Number(deposito.estado))) {
                throw new ConflictException('El estado del depósito requiere revisión manual.');
            }
            const [cuenta] = await manager.query('SELECT id FROM cuenta_bancos WHERE id = ?', [bancoId]);
            if (!cuenta) throw new NotFoundException('Cuenta bancaria no encontrada.');
            await manager.query(`
                UPDATE depositos_clientes SET estado = 1, banco_id = ?, usuario_valido = ?,
                fecha_revisado = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
            `, [bancoId, usuario, fechaHonduras().fecha, id]);
            return { success: true };
        });
    }

    async rechazar(id: string, motivo: unknown, usuario: string) {
        if (typeof motivo !== 'string' || !motivo.trim() || motivo.trim().length > 255) {
            throw new BadRequestException('Escribe un motivo de rechazo de hasta 255 caracteres.');
        }
        return this.db.transaction(async manager => {
            const [deposito] = await manager.query(
                'SELECT estado, banco_id FROM depositos_clientes WHERE id = ? FOR UPDATE', [this.id(id)],
            );
            if (!deposito) throw new NotFoundException('Depósito no encontrado.');
            if (![0, 1].includes(Number(deposito.estado)) || deposito.banco_id) {
                throw new ConflictException('Solo puedes rechazar depósitos pendientes de validar.');
            }
            const [nota] = await manager.query('SELECT id FROM nota_credito_clientes WHERE deposito_id = ? LIMIT 1', [id]);
            if (nota) throw new ConflictException('El depósito ya tiene notas de crédito.');
            await manager.query(`
                UPDATE depositos_clientes
                SET estado = 2, monto_actual = 0, motivo_rechazo = ?, usuario_valido = ?,
                    fecha_revisado = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
            `, [motivo.trim(), usuario, fechaHonduras().fecha, id]);
            return { success: true };
        });
    }

    async crearNota(id: string, body: Record<string, unknown>, usuario: string) {
        const ventaId = this.id(body.venta_id);
        const centavos = this.dinero(body.monto);
        const operacionUuid = this.operacion(body.operacion_uuid);
        const hash = createHash('sha256').update(JSON.stringify([id, ventaId, centavos, usuario])).digest('hex');
        return this.db.transaction(async manager => {
            const [deposito] = await manager.query(`
                SELECT monto_actual, estado, banco_id, referencia, CAST(cliente_id AS CHAR) AS cliente_id,
                    CAST(venta_id AS CHAR) AS venta_id FROM depositos_clientes WHERE id = ? FOR UPDATE
            `, [this.id(id)]);
            if (!deposito) throw new NotFoundException('Depósito no encontrado.');
            const repository = manager.getRepository(NotaCreditoClientes);
            const previa = await repository.findOneBy({ operacion_uuid: operacionUuid });
            if (previa) {
                if (previa.operacion_hash !== hash) throw new ConflictException('La operación ya se usó con otros datos.');
                return { codigo: previa.codigo, slug: previa.slug };
            }
            if (Number(deposito.estado) !== 1 || !deposito.banco_id) throw new ConflictException('Primero valida el depósito.');
            const saldo = Math.round(Number(deposito.monto_actual) * 100);
            if (centavos > saldo) throw new ConflictException('El monto solicitado supera el saldo pendiente.');
            const [venta] = await manager.query('SELECT CAST(cliente_id AS CHAR) AS cliente_id FROM ventas WHERE id = ?', [ventaId]);
            const clienteId = deposito.cliente_id ?? (await manager.query(
                'SELECT CAST(cliente_id AS CHAR) AS cliente_id FROM ventas WHERE id = ?', [deposito.venta_id],
            ))[0]?.cliente_id;
            if (!clienteId || venta?.cliente_id !== clienteId) throw new BadRequestException('La venta debe pertenecer al cliente del depósito.');
            await manager.query('SELECT id FROM clientes WHERE id = ? FOR UPDATE', [clienteId]);
            const contador = await this.contadores.siguiente(manager, clienteId);
            const codigo = `NC-${clienteId}-${String(contador).padStart(6, '0')}`;
            if (codigo.length > 30) throw new BadRequestException('El código generado excede la longitud permitida.');
            const monto = centavos / 100;
            const slug = randomUUID();
            await repository.save(repository.create({
                slug, codigo, contador, cliente_id: clienteId, deposito_id: id, user_id: usuario,
                venta_id: ventaId, recibo_id: null, recibo_id_2: null, anticipo_cliente_id: null, cc_id: null,
                ct_libro_diario_id: null, tipo_nota_credito_id: tipoNotaDeposito, tipo: 1, estado: 1,
                origen: NotaCreditoOrigen.CONTABILIDAD, modalidad: NotaCreditoModalidad.CUENTA, uso: null,
                referencia: deposito.referencia, concepto: 'Nota de crédito origen de un depósito de cliente',
                monto, saldo_disponible: monto.toFixed(2), saldo_anterior: 0, saldo_nuevo: monto,
                operacion_uuid: operacionUuid, operacion_hash: hash, created_at: new Date(), updated_at: new Date(),
            }));
            await manager.query('UPDATE depositos_clientes SET monto_actual = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [((saldo - centavos) / 100).toFixed(2), id]);
            return { codigo, slug };
        });
    }
}
