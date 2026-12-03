-- MySQL 8. Ejecutar con permisos CREATE ROUTINE y TRIGGER.
-- Revisar primero posibles carritos con más de una solicitud vigente.
SELECT carrito_compra_id, COUNT(*) solicitudes
FROM solicitud_creditos
WHERE carrito_compra_id IS NOT NULL AND estado_revision IN ('EN_REVISION','DEVUELTO','APROBADO')
GROUP BY carrito_compra_id HAVING COUNT(*) > 1;

-- Identificar solicitudes existentes que requieren revisión por cantidad.
SELECT s.codigo, s.estado_revision, s.carrito_compra_id, l.id linea, l.cantidad
FROM solicitud_creditos s
JOIN cuerpo_carrito_compras l ON l.carrito_compra_id=s.carrito_compra_id AND l.estado=1
WHERE s.estado_revision IN ('EN_REVISION','DEVUELTO','APROBADO') AND l.cantidad<>1;

DELIMITER $$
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

CREATE TRIGGER tk_sdc_carrito_insert BEFORE INSERT ON solicitud_creditos
FOR EACH ROW
BEGIN
    DECLARE actual VARCHAR(30);
    IF NEW.carrito_compra_id IS NOT NULL AND NEW.estado_revision='EN_REVISION' THEN
        SELECT estado INTO actual FROM carrito_compras WHERE id=NEW.carrito_compra_id FOR UPDATE;
        IF actual IS NULL OR actual<>'ABIERTO' THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Solo un carrito abierto puede enviarse a solicitud.';
        END IF;
        CALL tk_sdc_validar_planes(NEW.carrito_compra_id,NEW.planes_aprobados_snapshot);
        UPDATE carrito_compras SET estado='EN_SOLICITUD',updated_at=CURRENT_TIMESTAMP WHERE id=NEW.carrito_compra_id;
    END IF;
END$$

CREATE TRIGGER tk_sdc_carrito_update BEFORE UPDATE ON solicitud_creditos
FOR EACH ROW
BEGIN
    DECLARE actual VARCHAR(30);
    IF NEW.carrito_compra_id IS NOT NULL AND NEW.estado_revision<>OLD.estado_revision THEN
        SELECT estado INTO actual FROM carrito_compras WHERE id=NEW.carrito_compra_id FOR UPDATE;
        IF NEW.estado_revision IN ('EN_REVISION','APROBADO','CONVERTIDO_VENTA') THEN
            CALL tk_sdc_validar_planes(NEW.carrito_compra_id,NEW.planes_aprobados_snapshot);
        END IF;
        IF actual='CONVERTIDO_VENTA' AND NEW.estado_revision<>'CONVERTIDO_VENTA' THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Este carrito ya se convirtió en venta.';
        END IF;
        UPDATE carrito_compras SET estado=CASE NEW.estado_revision
            WHEN 'EN_REVISION' THEN 'EN_SOLICITUD' WHEN 'DEVUELTO' THEN 'EN_SOLICITUD'
            WHEN 'APROBADO' THEN 'APROBADO' WHEN 'RECHAZADO' THEN 'RECHAZADO'
            WHEN 'CANCELADO' THEN 'CANCELADO' WHEN 'CONVERTIDO_VENTA' THEN 'CONVERTIDO_VENTA'
            ELSE estado END,updated_at=CURRENT_TIMESTAMP WHERE id=NEW.carrito_compra_id;
    END IF;
END$$

CREATE PROCEDURE tk_carrito_exigir_abierto(IN carrito BIGINT UNSIGNED)
BEGIN
    DECLARE actual VARCHAR(30);
    SELECT estado INTO actual FROM carrito_compras WHERE id=carrito FOR UPDATE;
    IF actual IS NULL OR actual<>'ABIERTO' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Solo se pueden editar carritos abiertos.';
    END IF;
END$$

CREATE TRIGGER tk_carrito_nombre_abierto BEFORE UPDATE ON carrito_compras
FOR EACH ROW BEGIN
    IF OLD.estado<>'ABIERTO' AND NOT (NEW.nombre <=> OLD.nombre) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Solo se puede renombrar un carrito abierto.';
    END IF;
END$$

CREATE TRIGGER tk_carrito_lineas_insert BEFORE INSERT ON cuerpo_carrito_compras
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(NEW.carrito_compra_id);
END$$

CREATE TRIGGER tk_carrito_lineas_update BEFORE UPDATE ON cuerpo_carrito_compras
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(OLD.carrito_compra_id);
    IF NEW.carrito_compra_id<>OLD.carrito_compra_id THEN
        CALL tk_carrito_exigir_abierto(NEW.carrito_compra_id);
    END IF;
END$$

CREATE TRIGGER tk_carrito_lineas_delete BEFORE DELETE ON cuerpo_carrito_compras
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(OLD.carrito_compra_id);
END$$

CREATE TRIGGER tk_carrito_planes_insert BEFORE INSERT ON carrito_compra_planes
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(NEW.carrito_compra_id);
END$$

CREATE TRIGGER tk_carrito_planes_update BEFORE UPDATE ON carrito_compra_planes
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(OLD.carrito_compra_id);
    IF NEW.carrito_compra_id<>OLD.carrito_compra_id THEN
        CALL tk_carrito_exigir_abierto(NEW.carrito_compra_id);
    END IF;
END$$

CREATE TRIGGER tk_carrito_planes_delete BEFORE DELETE ON carrito_compra_planes
FOR EACH ROW BEGIN
    CALL tk_carrito_exigir_abierto(OLD.carrito_compra_id);
END$$

DELIMITER ;

-- Sincronizar los carritos históricos con su última solicitud no borrador.
-- CONVERTIDO_VENTA conserva prioridad si algún registro antiguo tiene solicitudes posteriores.
UPDATE carrito_compras c
JOIN solicitud_creditos s ON s.id=(
    SELECT sc.id FROM solicitud_creditos sc
    WHERE sc.carrito_compra_id=c.id AND sc.estado_revision<>'BORRADOR'
    ORDER BY (sc.estado_revision='CONVERTIDO_VENTA') DESC,sc.id DESC LIMIT 1
)
SET c.estado=CASE s.estado_revision
    WHEN 'EN_REVISION' THEN 'EN_SOLICITUD' WHEN 'DEVUELTO' THEN 'EN_SOLICITUD'
    WHEN 'APROBADO' THEN 'APROBADO' WHEN 'RECHAZADO' THEN 'RECHAZADO'
    WHEN 'CANCELADO' THEN 'CANCELADO' WHEN 'CONVERTIDO_VENTA' THEN 'CONVERTIDO_VENTA'
    ELSE c.estado END
WHERE c.estado<>'CONVERTIDO_VENTA';
