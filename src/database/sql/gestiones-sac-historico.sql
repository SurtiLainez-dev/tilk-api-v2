-- Ejecutar después de gestiones-sac.sql. Rango inclusivo: 1 de noviembre de 2026 hasta hoy en Honduras.
-- Reejecutable. No sobrescribe encuestas, agentes ni respuestas.
SET @desde_sac = DATE('2026-11-01');
SET @hasta_sac = DATE(UTC_TIMESTAMP() - INTERVAL 6 HOUR);

INSERT INTO sac_gestiones (venta_id,factura_id,fecha_venta,sucursal_id)
SELECT f.venta_id,f.factura_id,f.fecha_venta,f.sucursal_id
FROM sac_gestion_facturas_fuente f
WHERE f.fecha_venta BETWEEN @desde_sac AND @hasta_sac
  AND NOT EXISTS (SELECT 1 FROM sac_gestiones g WHERE g.venta_id=f.venta_id)
ORDER BY f.fecha_venta,f.factura_id
ON DUPLICATE KEY UPDATE venta_id=sac_gestiones.venta_id;

SELECT ROW_COUNT() AS gestiones_registradas, @desde_sac AS desde, @hasta_sac AS hasta;
