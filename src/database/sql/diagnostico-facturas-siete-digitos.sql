-- Facturas con sufijo de siete dígitos emitidas después de septiembre de 2026.
-- Consulta de solo lectura. correlativo_propuesto es para revisión.
WITH candidatas AS (
    SELECT f.id AS factura_id, f.venta_id, f.sucursal_id, f.fecha, f.hora,
           f.estado, f.directrices__impresion_id AS directriz_id,
           f.contador AS contador_guardado,
           TRIM(TRAILING '-' FROM NULLIF(TRIM(d.codigo_post_contador), '')) AS prefijo_directriz,
           d.contador_inicial, d.contador_final,
           SUBSTRING_INDEX(TRIM(f.contador), '-', -1) AS sufijo,
           CASE WHEN TRIM(f.contador) REGEXP '^[0-9]{3}-[0-9]{3}-[0-9]{2}-[0-9]{7}$'
                THEN SUBSTRING_INDEX(TRIM(f.contador), '-', 3)
                ELSE TRIM(TRAILING '-' FROM NULLIF(TRIM(d.codigo_post_contador), ''))
           END AS prefijo
    FROM factura_ventas f
    LEFT JOIN directrices__impresions d ON d.id = f.directrices__impresion_id
    WHERE f.fecha >= '2026-10-01'
      AND TRIM(f.contador) REGEXP '^([0-9]{3}-[0-9]{3}-[0-9]{2}-)?[0-9]{7}$'
)
SELECT factura_id, venta_id, sucursal_id, fecha, hora, estado, directriz_id,
       contador_guardado, prefijo_directriz, contador_inicial, contador_final,
       CONCAT(prefijo, '-', LPAD(sufijo, 8, '0')) AS correlativo_propuesto,
       CASE
           WHEN prefijo IS NULL THEN 'SIN PREFIJO'
           WHEN prefijo_directriz IS NULL OR prefijo <> prefijo_directriz THEN 'REVISAR DIRECTRIZ'
           WHEN contador_inicial IS NULL OR contador_final IS NULL THEN 'REVISAR RANGO'
           WHEN CAST(sufijo AS UNSIGNED) NOT BETWEEN CAST(contador_inicial AS UNSIGNED) AND CAST(contador_final AS UNSIGNED)
               THEN 'FUERA DE RANGO'
           ELSE 'EN RANGO'
       END AS validacion
FROM candidatas
ORDER BY fecha, hora, factura_id;
