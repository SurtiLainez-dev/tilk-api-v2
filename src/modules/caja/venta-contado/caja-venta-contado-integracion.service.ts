import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { VentasService } from '../../ventas/ventas.service.js';
import { PagosContratosService } from '../../ventas/pagos_contratos/pagos-contratos.service.js';
import { FacturasContadosService } from '../../ventas/facturas_contados/facturas-contados.service.js';
import { OrdenEntregaVentasService } from '../../ventas/inventario/orden-entrega-ventas.service.js';
import { RemisionVentaCreada } from '../../inventario/inventario-ventas.service.js';
import { CodigoDirectriz, PostearCuentaDirectrizService } from '../postear_cuenta/postear-cuenta-directriz.service.js';
import { VerificarDocumentosQrService } from '../../auth-documentos/verificar-documentos-qr.service.js';
import { PostearCuentaHistorialCajaService } from '../postear_cuenta/postear-cuenta-historial-caja.service.js';
import { PostearCuentaMontoLetrasService } from '../postear_cuenta/postear-cuenta-monto-letras.service.js';
import { fechaHonduras } from '../../../common/helpers/fecha.helper.js';

import {
    ContextoProcesarVentaContado,
    VentaContadoRegistrada,
    FacturaContadoRegistrada,
    CargoAdministrativoMoto,
} from './caja-venta-contado-procesar.service.js';

import { VentaContadoValidada } from './caja-venta-contado-validacion.service.js';

@Injectable()
export class CajaVentaContadoIntegracionService {
    private readonly logger = new Logger(CajaVentaContadoIntegracionService.name);

    constructor(
        private readonly ventasService: VentasService,
        private readonly pagosContratosService: PagosContratosService,
        private readonly facturasContadosService: FacturasContadosService,
        private readonly historialCaja: PostearCuentaHistorialCajaService,
        private readonly montoLetras: PostearCuentaMontoLetrasService,
        private readonly ordenEntregaVentas: OrdenEntregaVentasService,
        private readonly directriz: PostearCuentaDirectrizService,
        private readonly verificarQr: VerificarDocumentosQrService,
    ) {}

    private async obtenerClienteId(manager: EntityManager, slug: string): Promise<string> {
        const clientes: { id: string | number }[] = await manager.query(
            'SELECT id FROM clientes WHERE slug = ? LIMIT 1',
            [slug],
        );

        if (!clientes.length) {
            throw new NotFoundException('No se encontró el cliente seleccionado.');
        }

        return String(clientes[0].id);
    }

    private async obtenerColaboradorId(manager: EntityManager, userId: string): Promise<string> {
        const usuarios: { colaborador_id: string | number | null }[] = await manager.query(
            'SELECT colaborador_id FROM users WHERE id = ? LIMIT 1',
            [userId],
        );

        if (!usuarios.length || !usuarios[0].colaborador_id) {
            throw new BadRequestException('El usuario autenticado no tiene un colaborador asignado.');
        }

        return String(usuarios[0].colaborador_id);
    }

    async crearVenta(
        manager: EntityManager,
        venta: VentaContadoValidada,
        contexto: ContextoProcesarVentaContado,
    ): Promise<VentaContadoRegistrada> {
        this.logger.log(`[VENTA] Creando venta. Sucursal=${contexto.sucursalId}, Caja=${contexto.cajaId}, Total=${venta.total}`);

        const clienteId = await this.obtenerClienteId(manager, venta.cliente_slug);
        const colaboradorId = await this.obtenerColaboradorId(manager, contexto.userId);

        const registrada = await this.ventasService.crearVenta({
            cliente_id: clienteId,
            sucursal_id: contexto.sucursalId,
            colaborador_id: colaboradorId,
            cob_segmento_id: '17',
            tipo_venta: 1,
            total: Number(venta.total),
            saldo_actual: 0,
            estado: 3,
            num_cuotas: 0,
            is_aceptado: 1,
            tasa_mora: 0,
            estado_garantia: 0,
            is_facturado: 1,
            facturada: 1,
        }, manager);

        return {
            ventaId: String(registrada.id),
            codigoVenta: String(registrada.cod),
        };
    }

    async crearContrato(
        manager: EntityManager,
        venta: VentaContadoValidada,
        _contexto: ContextoProcesarVentaContado,
        ventaRegistrada: VentaContadoRegistrada,
    ): Promise<void> {
        const total = Number(venta.total);
        this.logger.log(`[CONTRATO] Venta=${ventaRegistrada.ventaId}, Total=${total}`);

        await this.pagosContratosService.crearPagoContrato({
            venta_id: ventaRegistrada.ventaId,
            pago_inicial: total,
            total_pago: 0,
            total_abonado: 0,
            saldo_actual: 0,
            detalle: 'VENTA DE CONTADO',
            is_mora: 0,
            mora: 0,
            inicio_mora: null,
            capital: 0,
            interes: 0,
            fecha_pago: new Date(),
            is_cobro_mora: 0,
            estado: 1,
            saldo_cap: total,
        }, manager);
    }

    async crearFactura(
        manager: EntityManager,
        venta: VentaContadoValidada,
        contexto: ContextoProcesarVentaContado,
        ventaRegistrada: VentaContadoRegistrada,
        numeracion: CodigoDirectriz,
    ): Promise<FacturaContadoRegistrada> {
        const total = Number(venta.total);
        const subTotal = Number(venta.sub_total);
        const impuesto = Number(venta.impuesto);

        this.logger.log(`[FACTURA] Venta=${ventaRegistrada.ventaId}, Numero=${numeracion.codigo}`);

        const esEfectivo = venta.forma_pago_id === '3';
        const recibido = esEfectivo ? Number(venta.monto_recibido ?? venta.total) : total;

        if (!Number.isFinite(recibido) || recibido < total) {
            throw new BadRequestException('El monto recibido no puede ser menor que el total de la venta.');
        }

        const cambio = esEfectivo
            ? Math.round((recibido - total) * 100) / 100
            : 0;

        // Fecha y hora de Honduras mediante el helper global.
        const { fecha: fechaHN, hora: horaHN, created_at, updated_at } = fechaHonduras();

        this.logger.log(`[FACTURA_HORA] FechaHN=${fechaHN}, HoraHN=${horaHN}`);

        const resultado: { insertId?: number | string } = await manager.query(
            `
                INSERT INTO factura_ventas (
                    directrices__impresion_id,
                    venta_id,
                    sucursal_id,
                    caja_id,
                    user_id,
                    fecha,
                    hora,
                    cuerpo,
                    contador,
                    sub_total,
                    impuesto,
                    total,
                    efectivo,
                    cambio,
                    total_string,
                    estado,
                    descuento,
                    created_at,
                    updated_at
                ) VALUES (
                             ?, ?, ?, ?, ?,
                             ?, ?,
                             NULL, ?, ?, ?, ?, ?, ?, ?,
                             1, 0, ?, ?
                         )
            `,
            [
                numeracion.directriz_id,
                ventaRegistrada.ventaId,
                contexto.sucursalId,
                contexto.cajaId,
                contexto.userId,
                fechaHN,
                horaHN,
                numeracion.codigo,
                subTotal,
                impuesto,
                total,
                recibido,
                cambio,
                this.montoLetras.convertir(total),
                created_at,
                updated_at,
            ],
        );

        if (!resultado?.insertId) {
            throw new InternalServerErrorException('No se pudo registrar la factura de contado.');
        }

        return {
            facturaId: String(resultado.insertId),
            codigoFactura: numeracion.codigo,
        };
    }

    async registrarDetalles(
        manager: EntityManager,
        venta: VentaContadoValidada,
        ventaRegistrada: VentaContadoRegistrada,
        _facturaRegistrada: FacturaContadoRegistrada,
        remisiones: RemisionVentaCreada[],
    ): Promise<void> {
        this.logger.log(`[DETALLES] Venta=${ventaRegistrada.ventaId}, Unidades=${remisiones.length}`);

        const { created_at, updated_at } = fechaHonduras();

        let posicion = 0;

        for (const articulo of venta.articulos) {
            for (let unidad = 0; unidad < articulo.cantidad; unidad++) {
                const remision = remisiones[posicion++];

                if (
                    !remision ||
                    remision.articulo_id !== articulo.articulo_id ||
                    remision.es_regalia !== articulo.es_regalia
                ) {
                    throw new InternalServerErrorException(
                        `La remisión del artículo ${articulo.articulo_id} no coincide con el detalle de la venta.`,
                    );
                }

                await this.facturasContadosService.crearFacturaContado({
                    venta_id: ventaRegistrada.ventaId,
                    articulo_id: articulo.articulo_id,
                    cantidad: 1,
                    precio: articulo.es_regalia ? 0 : Number(articulo.precio),
                    total: articulo.es_regalia ? 0 : Number(articulo.precio),
                    is_remision: 1,
                    remision_articulo_id: remision.remision_articulo_id,
                    estado_articulo_id: articulo.estado_articulo_id,
                    combo_id: articulo.combo_id,
                }, manager);

                if (articulo.es_regalia) {
                    await manager.query(
                        'INSERT INTO regalias_ventas (venta_id, articulo_id, estado, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
                        [ventaRegistrada.ventaId, articulo.articulo_id, created_at, updated_at],
                    );

                    this.logger.log(
                        `[REGALIA] Venta=${ventaRegistrada.ventaId}, Articulo=${articulo.articulo_id}, Remision=${remision.remision_articulo_id}`,
                    );
                }
            }
        }

        if (posicion !== remisiones.length) {
            throw new InternalServerErrorException(
                'Existen remisiones que no corresponden a los detalles de la venta.',
            );
        }
    }

    // NUEVO: Crear orden de entrega dentro de la transacción de facturación.
    async crearOrdenEntrega(
        manager: EntityManager,
        ventaRegistrada: VentaContadoRegistrada,
    ): Promise<void> {
        this.logger.log(
            `[ORDEN_ENTREGA_INICIO] Venta=${ventaRegistrada.codigoVenta} VentaId=${ventaRegistrada.ventaId}`,
        );

        const orden = await this.ordenEntregaVentas.crear(
            manager,
            ventaRegistrada.ventaId,
        );

        this.logger.log(
            `[ORDEN_ENTREGA_OK] Venta=${ventaRegistrada.codigoVenta} Orden=${orden.codigo} OrdenId=${orden.ordenEntregaId} RevisadoAdmin=1`,
        );
    }

    async registrarPago(
        manager: EntityManager,
        venta: VentaContadoValidada,
        contexto: ContextoProcesarVentaContado,
        _ventaRegistrada: VentaContadoRegistrada,
        facturaRegistrada: FacturaContadoRegistrada,
        codigoReciboDxc: string | null,
    ): Promise<void> {
        this.logger.log(
            `[PAGO] Caja=${contexto.cajaId}, Factura=${facturaRegistrada.facturaId}, Total=${venta.total}, Forma=${venta.forma_pago_id}`,
        );

        await this.historialCaja.registrar(manager, {
            caja_id: contexto.cajaId,
            forma_pago_id: venta.forma_pago_id,
            recibo_id: null,
            factura_id: facturaRegistrada.facturaId,
            referencia: facturaRegistrada.codigoFactura,
            total: venta.forma_pago_id === '12' ? '0.00' : venta.total,
            tipo: 0,
            tipo_documento: 1,
            codigo_recibo_dxc_incluido: codigoReciboDxc,
            historial: venta.observacion || null,
        });
    }

    async registrarReciboDxc(
        manager: EntityManager,
        venta: VentaContadoValidada,
        contexto: ContextoProcesarVentaContado,
        ventaRegistrada: VentaContadoRegistrada,
        cargos: CargoAdministrativoMoto[],
    ): Promise<string> {
        const descripcion = 'Trámite de compra de motocicleta de contado';
        const { fecha, hora, created_at, updated_at } = fechaHonduras();
        const total = cargos.reduce((suma, cargo) => suma + cargo.centavos, 0) / 100;
        const numeracion = await this.directriz.prepararCodigo(manager, contexto.sucursalId, 1);
        const { codigo } = numeracion;
        const existente = await manager.query('SELECT id FROM recibos WHERE codigo = ? LIMIT 1', [codigo]);
        if (existente.length) throw new InternalServerErrorException('El código del recibo DXC ya existe.');

        const recibo = await manager.query(`
            INSERT INTO recibos (
                venta_id, codigo, fecha, hora, observacion, total, user_id, pago,
                sucursal_id, caja_id, saldo_actual_venta, saldo_nuevo, file,
                total_capital, total_interes, total_mora, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '1', 0, 0, 0, ?, ?)
        `, [
            ventaRegistrada.ventaId, codigo, fecha, hora, descripcion, total,
            contexto.userId, this.montoLetras.convertir(total), contexto.sucursalId,
            contexto.cajaId, total, created_at, updated_at,
        ]);
        if (!recibo.insertId) throw new InternalServerErrorException('No se pudo crear el recibo DXC.');
        const reciboId = String(recibo.insertId);

        for (const cargo of cargos) {
            const [moto] = await manager.query(
                'SELECT motor, chasis FROM motocicletas WHERE remision_articulo_id = ?',
                [cargo.remisionId],
            );
            if (!moto?.motor || !moto?.chasis) {
                throw new BadRequestException('La motocicleta debe tener motor y chasis registrados para emitir el recibo DXC.');
            }
            const observacion = `Motocicleta motor: ${moto.motor}, chasis: ${moto.chasis}`;
            const monto = (cargo.centavos / 100).toFixed(2);
            const pago = await manager.query(`
                INSERT INTO pagos_extras_ventas
                    (venta_id, total, total_inicial, descripcion, observacion, estado, fecha_pago, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
            `, [ventaRegistrada.ventaId, monto, monto, descripcion, observacion, fecha, created_at, updated_at]);
            if (!pago.insertId) throw new InternalServerErrorException('No se pudo registrar el cargo DXC.');

            await manager.query(`
                INSERT INTO cuerpo_pagos_extras
                    (recibo_id, pagos_extras_venta_id, detalle, total, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
            `, [reciboId, String(pago.insertId), observacion, monto, created_at, updated_at]);
            await manager.query(
                'UPDATE pagos_extras_ventas SET total = 0, estado = 2, updated_at = ? WHERE id = ?',
                [updated_at, String(pago.insertId)],
            );
        }

        await this.historialCaja.registrar(manager, {
            caja_id: contexto.cajaId,
            forma_pago_id: venta.forma_pago_id,
            recibo_id: reciboId,
            referencia: codigo,
            total: '0.00',
            tipo: 0,
            tipo_documento: 2,
            historial: descripcion,
            recibo_dxc_incluido_en_factura: true,
        });
        await this.directriz.actualizarContador(manager, numeracion);
        await this.verificarQr.registrar(manager, {
            url_verificacion: `cajas/recibos/usuario=SURTI-CREDITOS/recibo=${codigo}/`,
            referencia: codigo,
            detalle: `RECIBO DXC DE LA VENTA ${ventaRegistrada.codigoVenta} POR L. ${total.toFixed(2)}`,
            tipo: 'RECIBO_POSTEO',
            autor: contexto.userId,
        });
        return codigo;
    }

    async actualizarMotocicletas(
        manager: EntityManager,
        remisiones: RemisionVentaCreada[],
        _facturaRegistrada: FacturaContadoRegistrada,
    ): Promise<void> {
        const remisionIds = [...new Set(
            remisiones.map(remision => String(remision.remision_articulo_id)),
        )];

        this.logger.log(`[MOTOCICLETAS] Revisando ${remisionIds.length} remisiones`);

        if (!remisionIds.length) return;

        const motocicletas: {
            id: string | number;
            remision_articulo_id: string | number;
            facturado: number | string | null;
        }[] = await manager.query(
            `
                SELECT m.id, m.remision_articulo_id, m.facturado
                FROM motocicletas m
                WHERE m.remision_articulo_id IN (${remisionIds.map(() => '?').join(',')})
                    FOR UPDATE
            `,
            remisionIds,
        );

        if (!motocicletas.length) return;

        for (const motocicleta of motocicletas) {
            if (Number(motocicleta.facturado) === 1) {
                throw new BadRequestException(
                    `La motocicleta vinculada a la remisión ${motocicleta.remision_articulo_id} ya está facturada.`,
                );
            }
        }

        const { updated_at } = fechaHonduras();

        const resultado = await manager.query(
            `
                UPDATE motocicletas
                SET facturado = 1, estado_notificar = 1, updated_at = ?
                WHERE remision_articulo_id IN (${remisionIds.map(() => '?').join(',')})
                  AND (facturado = 0 OR facturado IS NULL)
            `,
            [updated_at, ...remisionIds],
        );

        if (resultado.affectedRows !== motocicletas.length) {
            throw new InternalServerErrorException(
                'No se pudieron actualizar todas las motocicletas vendidas.',
            );
        }
    }
}
