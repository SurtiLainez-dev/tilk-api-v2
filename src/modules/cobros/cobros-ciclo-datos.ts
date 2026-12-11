import type { EntityManager } from 'typeorm';

// pagos_contratos es la fuente de días de gracia en el esquema vigente.
export const diasVencidos = (fecha: string) =>
    `GREATEST(0, DATEDIFF(${fecha}, pc.fecha_pago) - GREATEST(0, COALESCE(pc.dias_gracia, 0)))`;

export interface CuentaCiclo {
    id: string;
    cod: string;
    cliente: string;
    segmento_id: string | null;
    segmento: string | null;
    estado: number;
    saldo_actual: string;
    saldo_actual_cap: string;
    dias_registrados: number;
    saldo_detalle: string;
    capital_detalle: string;
    dias_mora: number;
    diferencias: number;
}

export async function cuentasCiclo(manager: EntityManager, id: string, hoy: string) {
    return manager.query<CuentaCiclo[]>(`
        SELECT CAST(v.id AS CHAR) AS id, v.cod, CONCAT_WS(' ', c.nombres, c.apellidos) AS cliente,
               CAST(v.cob_segmento_id AS CHAR) AS segmento_id, s.nombre AS segmento,
               v.estado, v.saldo_actual, v.saldo_actual_cap, v.dias_mora AS dias_registrados,
               COALESCE(SUM(CASE WHEN pc.estado IN (1,2) THEN ROUND(pc.saldo_actual,2) ELSE 0 END),0) AS saldo_detalle,
               COALESCE(SUM(CASE WHEN pc.estado IN (1,2) THEN ROUND(pc.saldo_cap,2) ELSE 0 END),0) AS capital_detalle,
               COALESCE(MAX(CASE WHEN pc.estado IN (1,2) AND pc.saldo_actual > 0 THEN ${diasVencidos('?')} ELSE 0 END),0) AS dias_mora,
               SUM(CASE WHEN pc.id IS NOT NULL AND (
                   (pc.estado IN (1,2) AND (pc.saldo_actual IS NULL OR pc.saldo_cap IS NULL OR pc.mora IS NULL
                       OR ROUND(pc.saldo_actual,2) <> ROUND(pc.saldo_cap,2)+ROUND(pc.mora,2)
                       OR LEAST(pc.saldo_actual, pc.saldo_cap, pc.mora)<0))
                   OR (pc.estado=3 AND pc.saldo_actual>0)
               ) THEN 1 ELSE 0 END) AS diferencias
        FROM ventas v JOIN clientes c ON c.id=v.cliente_id
        LEFT JOIN cob_segmentos s ON s.id=v.cob_segmento_id
        LEFT JOIN pagos_contratos pc ON pc.venta_id=v.id
        WHERE v.cob_portafolio_id=? AND v.tipo_venta=2
        GROUP BY v.id, v.cod, c.nombres, c.apellidos, v.cob_segmento_id, s.nombre, v.estado,
                 v.saldo_actual, v.saldo_actual_cap, v.dias_mora
        ORDER BY v.cod, v.id
    `, [hoy, id]);
}

export async function aperturaCiclo(manager: EntityManager, id: string, hoy: string, fin: string) {
    const cuentas = (await cuentasCiclo(manager, id, hoy))
        .filter(cuenta => [1, 2].includes(Number(cuenta.estado)) && Number(cuenta.saldo_actual) > 0);
    const cuentasActivas = new Set(cuentas.map(cuenta => cuenta.id));
    const obligacionesParaMora = await manager.query<Array<{
        id: string; venta_id: string; segmento_id: string | null; fecha_pago: string;
        saldo: string; capital: string; mora: string; dias_inicio: number; dias_fin: number;
        gracia: number; tasa_mora: number; is_mora: number; is_cobro_mora: number;
    }>>(`
        SELECT CAST(pc.id AS CHAR) AS id, CAST(v.id AS CHAR) AS venta_id,
               CAST(v.cob_segmento_id AS CHAR) AS segmento_id,
               DATE_FORMAT(pc.fecha_pago,'%Y-%m-%d') AS fecha_pago,
               pc.saldo_actual AS saldo, pc.saldo_cap AS capital, pc.mora,
               GREATEST(0, COALESCE(pc.dias_gracia,0)) AS gracia, v.tasa_mora, pc.is_mora, pc.is_cobro_mora,
               ${diasVencidos('?')} AS dias_inicio, ${diasVencidos('?')} AS dias_fin
        FROM ventas v JOIN pagos_contratos pc ON pc.venta_id=v.id
        WHERE v.cob_portafolio_id=? AND v.tipo_venta=2 AND v.estado IN (1,2)
          AND pc.estado IN (1,2) AND pc.saldo_actual>0 AND pc.fecha_pago<=?
        ORDER BY v.id, pc.fecha_pago, pc.id
    `, [hoy, fin, id, fin]);
    const cuotas = obligacionesParaMora.filter(c => cuentasActivas.has(c.venta_id) && c.fecha_pago >= hoy && c.fecha_pago <= fin);
    const centavos = (valor: unknown) => Math.round(Number(valor) * 100);
    const sumar = (valores: unknown[]) => valores.reduce<number>((a, b) => a + centavos(b), 0) / 100;
    const capital = sumar(cuentas.map(c => c.capital_detalle));
    const corriente = sumar(cuentas.filter(c => Number(c.dias_mora) === 0 && Number(c.saldo_actual) > 0).map(c => c.saldo_actual));
    const alDia = new Set(cuentas.filter(c => Number(c.dias_mora) === 0).map(c => c.id));
    const [moraRegistrada] = await manager.query<Array<{ monto: number | string }>>(`
        SELECT COALESCE(SUM(ROUND(pc.mora, 2)), 0) AS monto
        FROM ventas v JOIN pagos_contratos pc ON pc.venta_id = v.id
        WHERE v.cob_portafolio_id = ? AND pc.estado = 2 AND pc.mora > 0
    `, [id]);
    const recargosRegistrados = centavos(moraRegistrada?.monto ?? 0);
    let recargosNuevos = 0;
    let recargosNuevosAlDia = 0;
    for (const cuota of obligacionesParaMora) {
        const dias = Number(cuota.dias_fin) - Number(cuota.dias_inicio);
        if (dias <= 0 || Number(cuota.is_cobro_mora) !== 1) continue;
        const diario = centavos(cuota.capital) * Math.max(0, Number(cuota.tasa_mora)) / 3000;
        // El sistema anterior cobra la primera mora retroactiva y luego agrega redondeos diarios.
        const nuevo = Number(cuota.is_mora) === 1
            ? Math.round(diario) * dias
            : Math.round(diario * (Number(cuota.gracia) + Number(cuota.dias_inicio) + 1)) + Math.round(diario) * (dias - 1);
        recargosNuevos += nuevo;
        if (alDia.has(cuota.venta_id)) recargosNuevosAlDia += nuevo;
    }
    return { cuentas, cuotas, capital, corriente, normalidad: capital > 0 ? corriente / capital * 100 : null,
        total_cuotas: sumar(cuotas.map(c => c.saldo)),
        saldo_vencido_inicio: sumar(obligacionesParaMora.filter(c => Number(c.dias_inicio) > 0).map(c => c.saldo)),
        saldo_vencido_proyectado: sumar(obligacionesParaMora.filter(c => Number(c.dias_fin) > 0).map(c => c.saldo)),
        cuentas_que_caerian: new Set(obligacionesParaMora.filter(c => Number(c.dias_fin) > 0 && alDia.has(c.venta_id)).map(c => c.venta_id)).size,
        recargos_registrados: recargosRegistrados / 100, recargos_nuevos: recargosNuevos / 100,
        recargos_nuevos_al_dia: recargosNuevosAlDia / 100,
        recargos_proyectados: (recargosRegistrados + recargosNuevos) / 100 };
}
