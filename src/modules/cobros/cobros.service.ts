import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { ChatwootService } from '../whatsapp/services/chatwoot.service.js';

const canales = ['WHATSAPP', 'LLAMADA', 'VISITA', 'PISO', 'SMS', 'FACEBOOK', 'INSTAGRAM'];
const variables = ['cliente', 'cuenta', 'saldo', 'mora', 'dias_mora', 'proxima_gestion'];
const datosCuenta = `
    SELECT CAST(v.id AS CHAR) AS id, v.cod, CAST(v.cliente_id AS CHAR) AS cliente_id,
           CAST(v.cob_portafolio_id AS CHAR) AS portafolio_id, CAST(v.cob_segmento_id AS CHAR) AS segmento_id,
           v.estado, v.saldo_actual, v.mora, v.pagando, v.total_abonado, v.dias_mora,
           DATE_FORMAT(v.proxima_gestion, '%Y-%m-%d') AS proxima_gestion,
           CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente, s.mensaje_whatsapp, s.guion_llamada
    FROM ventas v JOIN clientes c ON c.id = v.cliente_id
    LEFT JOIN cob_segmentos s ON s.id = v.cob_segmento_id
`;
const filtroHoy = 'v.estado IN (1, 2) AND v.saldo_actual > 0 AND v.proxima_gestion <= ?';

@Injectable()
export class CobrosService {
    constructor(private readonly db: DataSource, private readonly chatwoot: ChatwootService) {}

    private id(valor: unknown) {
        if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor)) throw new BadRequestException('Identificador inválido.');
        return valor;
    }

    private texto(valor: unknown, limite: number, requerido = false) {
        if (typeof valor !== 'string' || valor.trim().length > limite || (requerido && !valor.trim())) {
            throw new BadRequestException('Revisa los campos de texto.');
        }
        return valor.trim();
    }

    private uuid(valor: unknown) {
        if (typeof valor !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(valor)) {
            throw new BadRequestException('Identificador de operación inválido.');
        }
        return valor.toLowerCase();
    }

    private async acceso(usuario: number, admin = false, manager = this.db.manager) {
        const [fila] = await manager.query(`
            SELECT u.estado, u.tipo_usuario_id, EXISTS (
                SELECT 1 FROM inicio_modulo_users permiso
                JOIN inicio_modulos modulo ON modulo.id = permiso.inicio_modulo_id
                WHERE permiso.user_id = u.id AND permiso.active = 1
                  AND modulo.\`key\` = 'cobros' AND modulo.disable = 0
            ) AS acceso_cobros
            FROM users u WHERE u.id = ?
        `, [usuario]);
        const administrador = Number(fila?.tipo_usuario_id) === 1;
        if (Number(fila?.estado) !== 1 || Number(fila?.acceso_cobros) !== 1 || (admin && !administrador)) {
            throw new ForbiddenException('No tienes acceso a esta operación de Cobros.');
        }
        return administrador;
    }

    private async portafolio(usuario: number, id: string, manager = this.db.manager, bloquear = false) {
        const admin = await this.acceso(usuario, false, manager);
        const [fila] = await manager.query(`
            SELECT CAST(id AS CHAR) AS id, nombre, codigo, CAST(user_id AS CHAR) AS user_id,
                   CAST(sucursal_id AS CHAR) AS sucursal_id
            FROM cob_portafolios WHERE id = ? AND (? OR user_id = ?) ${bloquear ? 'FOR UPDATE' : ''}
        `, [this.id(id), admin, usuario]);
        if (!fila) throw new NotFoundException('No tienes un portafolio accesible con ese identificador.');
        return fila;
    }

    async catalogo(usuario: number) {
        const admin = await this.acceso(usuario);
        const [segmentos, portafolios, usuarios, sucursales] = await Promise.all([
            this.db.query(`SELECT CAST(id AS CHAR) AS id, nombre, alias, inicio, final, color, explicacion,
                                  mensaje_whatsapp, guion_llamada FROM cob_segmentos ORDER BY inicio, id`),
            this.db.query(`SELECT CAST(p.id AS CHAR) AS id, p.nombre, p.codigo, CAST(p.user_id AS CHAR) AS user_id,
                                  CAST(p.sucursal_id AS CHAR) AS sucursal_id, u.usuario AS responsable, s.nombre AS sucursal
                           FROM cob_portafolios p LEFT JOIN users u ON u.id=p.user_id
                           LEFT JOIN sucursals s ON s.id=p.sucursal_id
                           WHERE ? OR p.user_id=? ORDER BY p.nombre, p.id`, [admin, usuario]),
            admin ? this.db.query('SELECT CAST(id AS CHAR) AS id, usuario AS nombre FROM users WHERE estado = 1 ORDER BY usuario') : [],
            admin ? this.db.query('SELECT CAST(id AS CHAR) AS id, nombre FROM sucursals ORDER BY nombre') : [],
        ]);
        return { admin, segmentos, portafolios, usuarios, sucursales, variables };
    }

    async guardarSegmento(usuario: number, id: string, body: Record<string, unknown>) {
        await this.acceso(usuario, true);
        const nombre = this.texto(body.nombre, 50, true);
        const alias = this.texto(body.alias, 25, true);
        const color = this.texto(body.color, 10);
        const explicacion = this.texto(body.explicacion, 3000);
        const mensaje = this.texto(body.mensaje_whatsapp ?? '', 1024);
        const guion = this.texto(body.guion_llamada ?? '', 4000);
        for (const plantilla of [mensaje, guion]) {
            const limpia = plantilla.replace(/\{\{([^{}]+)\}\}/g, (_token, variable: string) => {
                if (!variables.includes(variable.trim())) throw new BadRequestException('La plantilla contiene una variable desconocida.');
                return '';
            });
            if (/\{\{|\}\}/.test(limpia)) throw new BadRequestException('Revisa el formato de las variables.');
        }
        await this.db.transaction(async manager => {
            const segmentos = await manager.query<Array<{ id: string; inicio: number; final: number }>>(
                'SELECT CAST(id AS CHAR) AS id, inicio, final FROM cob_segmentos ORDER BY inicio, id FOR UPDATE',
            );
            const segmentoId = this.id(id);
            const segmento = segmentos.find(fila => fila.id === segmentoId);
            if (!segmento) throw new NotFoundException('Segmento no encontrado.');
            const inicio = body.inicio;
            const final = body.final;
            if (typeof inicio !== 'number' || typeof final !== 'number' || !Number.isInteger(inicio) ||
                !Number.isInteger(final) || final > 2147483647 ||
                (segmento.inicio === -1 ? inicio !== -1 || final !== -1 : inicio < 0 || final < inicio)) {
                throw new BadRequestException('Rango de mora inválido.');
            }
            if (inicio !== segmento.inicio || final !== segmento.final) {
                const rangos = segmentos.filter(fila => fila.inicio >= 0)
                    .map(fila => fila.id === id ? { inicio, final } : fila)
                    .sort((a, b) => a.inicio - b.inicio);
                if (rangos.some((fila, indice) => fila.inicio !== (indice ? rangos[indice - 1].final + 1 : 0)) ||
                    final < segmento.final && rangos[rangos.length - 1].final < segmento.final) {
                    throw new BadRequestException('Los segmentos deben cubrir los días de mora sin dejar huecos ni superponerse.');
                }
            }
            await manager.query(`
                UPDATE cob_segmentos SET nombre=?, alias=?, inicio=?, final=?, color=?, explicacion=?,
                    mensaje_whatsapp=?, guion_llamada=?, updated_at=CURRENT_TIMESTAMP WHERE id=?
            `, [nombre, alias, inicio, final, color, explicacion, mensaje || null, guion || null, id]);
        });
        return { ok: true };
    }

    async guardarPortafolio(usuario: number, id: string | null, body: Record<string, unknown>) {
        await this.acceso(usuario, true);
        const responsable = this.id(body.user_id);
        return this.db.transaction(async manager => {
            const [activo] = await manager.query('SELECT id FROM users WHERE id=? AND estado=1 FOR UPDATE', [responsable]);
            if (!activo) throw new BadRequestException('Selecciona un responsable activo.');
            if (id) {
                await this.portafolio(usuario, id, manager, true);
                await manager.query('UPDATE cob_portafolios SET user_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [responsable, id]);
                return { id };
            }
            const sucursal = this.id(body.sucursal_id);
            const [existe] = await manager.query('SELECT id FROM sucursals WHERE id=? FOR UPDATE', [sucursal]);
            if (!existe) throw new BadRequestException('Selecciona una sucursal válida.');
            const nombre = this.texto(body.nombre, 50, true);
            const codigo = this.texto(body.codigo, 10, true);
            const [duplicado] = await manager.query('SELECT id FROM cob_portafolios WHERE sucursal_id=? AND codigo=?', [sucursal, codigo]);
            if (duplicado) throw new ConflictException('El código ya existe para esta sucursal.');
            const resultado = await manager.query(`
                INSERT INTO cob_portafolios
                    (sucursal_id,user_id,nombre,codigo,total_ingresos,valor_cuotas,cant_cuentas,normalidad,
                     saldo_cumplimiento,gerencial,total_corriente,saldo_proyeccion,proyeccion_normalidad,
                     valor_cuotas_proyeccion,created_at,updated_at)
                VALUES (?,?,?,?,0,0,0,0,0,0,0,0,0,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            `, [sucursal, responsable, nombre, codigo]);
            return { id: String(resultado.insertId) };
        });
    }

    async tablero(usuario: number, id: string) {
        const portafolio = await this.portafolio(usuario, id);
        const hoy = fechaHonduras().fecha;
        const [segmentos, conteos, [pendientes]] = await Promise.all([
            this.db.query<Array<{ id: string; nombre: string; color: string }>>(
                'SELECT CAST(id AS CHAR) AS id, nombre, color FROM cob_segmentos ORDER BY inicio, id',
            ),
            this.db.query<Array<{ id: string | null; cantidad: number | string }>>(`SELECT CAST(v.cob_segmento_id AS CHAR) AS id, COUNT(*) AS cantidad
                           FROM ventas v WHERE v.cob_portafolio_id=? GROUP BY v.cob_segmento_id`, [id]),
            this.db.query(`SELECT COUNT(*) AS cantidad FROM ventas v WHERE v.cob_portafolio_id=? AND ${filtroHoy}`, [id, hoy]),
        ]);
        const cantidades = new Map(conteos.map(fila => [fila.id, Number(fila.cantidad)]));
        const ids = new Set(segmentos.map(fila => fila.id));
        const sinSegmento = conteos.filter(fila => !fila.id || !ids.has(fila.id)).reduce((suma, fila) => suma + Number(fila.cantidad), 0);
        return { portafolio, hoy, columnas: [
            { id: 'hoy', nombre: 'Gestiones de hoy', cantidad: Number(pendientes.cantidad) },
            ...segmentos.map(fila => ({ ...fila, cantidad: cantidades.get(fila.id) ?? 0 })),
            { id: 'sin-segmento', nombre: 'Sin segmento', cantidad: sinSegmento },
        ] };
    }

    async cuentas(usuario: number, id: string, columna: string, pagina = '1') {
        await this.portafolio(usuario, id);
        const numero = Number(pagina);
        if (!Number.isInteger(numero) || numero < 1 || numero > 100000) throw new BadRequestException('Página inválida.');
        const parametros: string[] = [id];
        let filtro = 's.id IS NULL';
        if (columna === 'hoy') {
            filtro = filtroHoy;
            parametros.push(fechaHonduras().fecha);
        } else if (columna !== 'sin-segmento') {
            filtro = 'v.cob_segmento_id=?';
            parametros.push(this.id(columna));
        }
        const filas = await this.db.query(`${datosCuenta}
            WHERE v.cob_portafolio_id=? AND ${filtro}
            ORDER BY v.proxima_gestion IS NULL, v.proxima_gestion, v.id LIMIT 26 OFFSET ?
        `, [...parametros, (numero - 1) * 25]);
        return { items: filas.slice(0, 25), mas: filas.length > 25 };
    }

    private async cuenta(usuario: number, id: string, manager = this.db.manager, bloquear = false) {
        const admin = await this.acceso(usuario, false, manager);
        const [fila] = await manager.query(`${datosCuenta}
            JOIN cob_portafolios p ON p.id = v.cob_portafolio_id
            WHERE v.id=? AND (? OR p.user_id=?) ${bloquear ? 'FOR UPDATE' : ''}
        `, [this.id(id), admin, usuario]);
        if (!fila) throw new NotFoundException('Cuenta no encontrada en tus portafolios.');
        return fila;
    }

    private async telefonos(cliente: string) {
        const filas = await this.db.query<Array<{ id: string; tel: string; cod_pais: string | null; detalle: string }>>(`
            SELECT CAST(id AS CHAR) AS id, tel, cod_pais, detalle FROM telefonos_clientes
            WHERE cliente_id=? AND COALESCE(mensajes_whatsaap,1)<>0 AND COALESCE(notificaciones,1)<>0
            ORDER BY is_principal DESC,id
        `, [cliente]);
        return filas.map(fila => {
            const tel = String(fila.tel).trim();
            const digitos = tel.replace(/\D/g, '');
            const pais = String(fila.cod_pais ?? '').replace(/\D/g, '');
            const numero = '+' + (tel.startsWith('+') ? digitos : tel.startsWith('00') ? digitos.slice(2) : pais ? pais + digitos : '');
            return { id: fila.id, numero, detalle: fila.detalle };
        }).filter(fila => /^\+[1-9]\d{6,14}$/.test(fila.numero));
    }

    private renderizar(plantilla: string | null, cuenta: Record<string, unknown>) {
        const dinero = (valor: unknown) => Number(valor).toLocaleString('es-HN', { style: 'currency', currency: 'HNL' });
        const valores: Record<string, string> = {
            cliente: String(cuenta.cliente), cuenta: String(cuenta.cod),
            saldo: dinero(cuenta.saldo_actual), mora: dinero(cuenta.mora), dias_mora: String(cuenta.dias_mora),
            proxima_gestion: String(cuenta.proxima_gestion ?? 'Sin programar'),
        };
        return (plantilla ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (token, clave) => valores[clave] ?? token);
    }

    async detalle(usuario: number, id: string) {
        const cuenta = await this.cuenta(usuario, id);
        const [telefonos, gestiones] = await Promise.all([
            this.telefonos(cuenta.cliente_id),
            this.db.query<Array<{ id: string; fecha: string; gestiones: string | Record<string, unknown> }>>(`
                           SELECT CAST(g.id AS CHAR) AS id, DATE_FORMAT(g.fecha_gestion,'%Y-%m-%d') AS fecha, g.gestiones
                           FROM cob_gestions g WHERE g.venta_id=? AND g.operacion_uuid IS NOT NULL
                           ORDER BY g.id DESC LIMIT 20`, [id]),
        ]);
        return { cuenta, telefonos, gestiones: gestiones.map(item => ({
            ...item, gestiones: typeof item.gestiones === 'string' ? JSON.parse(item.gestiones) : item.gestiones,
        })),
            mensaje: this.renderizar(cuenta.mensaje_whatsapp, cuenta),
            guion: this.renderizar(cuenta.guion_llamada, cuenta) };
    }

    async gestion(usuario: number, id: string, body: Record<string, unknown>) {
        const operacion = this.uuid(body.operacion_id);
        const canal = String(body.canal ?? '');
        if (!canales.includes(canal)) throw new BadRequestException('Selecciona una forma de contacto.');
        const comunicacion = this.texto(body.comunicacion, 4000, true);
        const respuesta = this.texto(body.respuesta ?? '', 4000);
        const hoy = fechaHonduras().fecha;
        if (typeof body.promesa !== 'boolean') throw new BadRequestException('Indica si hubo promesa de pago.');
        const promesa = body.promesa;
        let proxima: string;
        if (promesa) {
            const fecha = this.texto(body.fecha, 10, true);
            const dia = new Date(fecha + 'T00:00:00Z');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(dia.getTime()) ||
                dia.toISOString().slice(0, 10) !== fecha || fecha <= hoy) {
                throw new BadRequestException('La promesa debe quedar programada para una fecha posterior a hoy.');
            }
            proxima = fecha;
        } else {
            const dias = body.dias;
            if (typeof dias !== 'number' || !Number.isInteger(dias) || dias < 1 || dias > 365) {
                throw new BadRequestException('Indica entre 1 y 365 días para el próximo contacto.');
            }
            const dia = new Date(hoy + 'T00:00:00Z');
            dia.setUTCDate(dia.getUTCDate() + dias);
            proxima = dia.toISOString().slice(0, 10);
        }
        return this.db.transaction(async manager => {
            const cuenta = await this.cuenta(usuario, id, manager, true);
            const [procesada] = await manager.query(`
                SELECT CAST(venta_id AS CHAR) AS venta_id, gestiones FROM cob_gestions WHERE operacion_uuid=?
            `, [operacion]);
            if (procesada) {
                const datos = typeof procesada.gestiones === 'string' ? JSON.parse(procesada.gestiones) : procesada.gestiones;
                if (procesada.venta_id !== id || String(datos?.usuario_id) !== String(usuario)) {
                    throw new ConflictException('La operación ya se utilizó.');
                }
                return { proxima_gestion: datos.proxima_gestion };
            }
            if (![1, 2].includes(Number(cuenta.estado)) || Number(cuenta.saldo_actual) <= 0 || !cuenta.segmento_id) {
                throw new BadRequestException('La cuenta debe tener saldo pendiente y un segmento.');
            }
            if ((body.fecha_anterior ?? null) !== cuenta.proxima_gestion) {
                throw new ConflictException('La fecha de gestión cambió. Abre de nuevo la cuenta.');
            }
            const datos = { usuario_id: String(usuario), canal, comunicacion, respuesta, promesa,
                fecha_anterior: cuenta.proxima_gestion, proxima_gestion: proxima };
            await manager.query(`
                INSERT INTO cob_gestions (venta_id,cob_portafolio_id,cob_segmento_id,estado,titulo,fecha_gestion,
                    intereses,saldo_abonado,pagando,saldo_actual,saldo_dia,gestiones,operacion_uuid,created_at,updated_at)
                VALUES (?,?,?,'2',?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
            `, [id, cuenta.portafolio_id, cuenta.segmento_id, promesa ? 'Promesa de pago' : 'Seguimiento de cobro',
                hoy, 0, cuenta.total_abonado, cuenta.pagando, cuenta.saldo_actual, cuenta.pagando, JSON.stringify(datos), operacion]);
            if (promesa) {
                await manager.query(`
                    INSERT INTO promesa_pagos (venta_id,cliente_id,origen,usuario_id,fecha_anterior,
                        proxima_gestion,fecha_registro,estado,observacion_creador,observacion_cobrador)
                    VALUES (?,?,'SISTEMA',?,?,?,?,'PENDIENTE',?,?)
                `, [id, cuenta.cliente_id, usuario, cuenta.proxima_gestion, proxima, hoy, comunicacion, respuesta || null]);
            }
            await manager.query('UPDATE ventas SET proxima_gestion=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [proxima, id]);
            return { proxima_gestion: proxima };
        });
    }

    async whatsapp(usuario: number, id: string, body: Record<string, unknown>) {
        const cuenta = await this.cuenta(usuario, id);
        if (![1, 2].includes(Number(cuenta.estado)) || Number(cuenta.saldo_actual) <= 0) {
            throw new BadRequestException('La cuenta no tiene saldo pendiente.');
        }
        const operacion = this.uuid(body.operacion_id);
        const mensaje = this.texto(body.mensaje, 1024, true);
        const telefono = (await this.telefonos(cuenta.cliente_id)).find(fila => fila.id === body.telefono_id);
        if (!telefono) throw new BadRequestException('Selecciona un teléfono habilitado para avisos de WhatsApp.');
        try {
            await this.db.query(`
                INSERT INTO notificaciones_salientes (cliente_id,telefono_cliente_id,numero_destino,tipo,canal,
                    origen,usuario_id,venta_id,clave_idempotencia,contenido,estado,proveedor,creada_at,actualizada_at)
                VALUES (?,?,?,'COBRO','WHATSAPP','USUARIO',?,?,?,?,'EN_PROCESO','CHATWOOT',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
            `, [cuenta.cliente_id, telefono.id, telefono.numero, usuario, id, operacion, mensaje]);
        } catch (error) {
            if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') throw new ConflictException('Este envío ya se solicitó.');
            throw error;
        }
        let envio: Awaited<ReturnType<ChatwootService['enviarCobro']>>;
        try {
            envio = await this.chatwoot.enviarCobro(telefono.numero, mensaje);
        } catch (error) {
            const rechazo = error instanceof BadRequestException;
            await this.db.query('UPDATE notificaciones_salientes SET estado=?, error_detalle=? WHERE clave_idempotencia=?',
                [rechazo ? 'FALLIDA' : 'SIN_CONFIRMAR', rechazo ? error.message : 'Chatwoot no confirmó el envío.', operacion]);
            throw error;
        }
        await this.db.query(`
            UPDATE notificaciones_salientes SET estado='ENVIADA', cuenta_proveedor_id=?, conversacion_proveedor_id=?,
                mensaje_proveedor_id=?, enviada_at=UTC_TIMESTAMP(3) WHERE clave_idempotencia=?
        `, [envio.cuenta, envio.conversacion, envio.mensaje, operacion]);
        return { ok: true };
    }
}
