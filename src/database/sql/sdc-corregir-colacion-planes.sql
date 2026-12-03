-- Ejecutar como script completo en el esquema donde ya existe el procedimiento.
-- Durante el reemplazo, pausar el envío de solicitudes hasta que CREATE termine.
DELIMITER $$
DROP PROCEDURE IF EXISTS tk_sdc_validar_planes$$
CREATE PROCEDURE tk_sdc_validar_planes(IN carrito BIGINT UNSIGNED, IN planes JSON)
BEGIN
    DECLARE lineas INT;
    DECLARE cubiertas INT;
    SELECT COUNT(*) INTO lineas FROM cuerpo_carrito_compras
        WHERE carrito_compra_id=carrito AND estado=1;
    IF planes IS NULL OR JSON_TYPE(planes)<>'ARRAY' OR lineas=0 OR JSON_LENGTH(planes)<>lineas THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Selecciona un plan por cada unidad del carrito.';
    END IF;
    SELECT COUNT(DISTINCT c.id) INTO cubiertas
        FROM JSON_TABLE(planes,'$[*]' COLUMNS (
            linea BIGINT UNSIGNED PATH '$.cuerpo_carrito_compra_id',
            articulo BIGINT UNSIGNED PATH '$.articulo_id',
            cantidad DECIMAL(9,2) PATH '$.cantidad',
            plan BIGINT UNSIGNED PATH '$.id_plan',
            prima DECIMAL(12,2) PATH '$.prima_cliente',
            capital DECIMAL(12,2) PATH '$.saldo_financiar',
            cuota DECIMAL(12,2) PATH '$.cuota',
            total DECIMAL(12,2) PATH '$.total_credito',
            cuotas INT PATH '$.cantidad_cuotas',
            periodo VARCHAR(16) PATH '$.periodo_pago'
        )) j JOIN cuerpo_carrito_compras c
          ON c.id=j.linea AND c.articulo_id=j.articulo AND c.carrito_compra_id=carrito AND c.estado=1
        WHERE c.cantidad=1 AND j.cantidad=1
          AND EXISTS (SELECT 1 FROM carrito_compra_planes p
              WHERE p.carrito_compra_id=carrito AND p.cuerpo_carrito_compra_id=c.id
                AND p.articulo_id=c.articulo_id AND p.estado=1 AND p.tk2_precio_plan_id=j.plan
                AND p.prima_cliente=j.prima AND p.saldo_financiar=j.capital AND p.cuota=j.cuota
                AND p.total_credito=j.total AND p.cantidad_cuotas=j.cuotas
                AND CONVERT(p.periodo_pago USING utf8mb4) COLLATE utf8mb4_unicode_ci
                  = CONVERT(j.periodo USING utf8mb4) COLLATE utf8mb4_unicode_ci
                AND CAST(p.detalle_plan->>'$.cantidad' AS DECIMAL(9,2))=1);
    IF cubiertas<>lineas THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Hay unidades sin un plan guardado vigente o agrupadas en una sola línea.';
    END IF;
    -- El generador legado reconstruye capital e interés usando el primer plan de cada SKU.
    IF EXISTS (
        SELECT 1 FROM cuerpo_carrito_compras
        WHERE carrito_compra_id=carrito AND estado=1 GROUP BY articulo_id
        HAVING COUNT(*)>1 AND COUNT(DISTINCT CAST(JSON_ARRAY(
            tk2_precio_plan_id, frecuencia_pago_aplicada, plazo_meses_aplicado, cantidad_cuotas_aplicada,
            tasa_interes_aplicada, prima_aplicada, monto_financiado, cuota_calculada, total_credito_linea,
            COALESCE(detalle_plan->>'$.precio_final', detalle_plan->>'$.precioFinal', detalle_plan->>'$.precio_contado'),
            COALESCE(detalle_plan->>'$.tipo_tasa', detalle_plan->>'$.tipoTasa', 'SIMPLE_MENSUAL')
        ) AS CHAR))>1
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Las unidades de un mismo artículo necesitan condiciones de financiación iguales.';
    END IF;
END$$
DELIMITER ;
