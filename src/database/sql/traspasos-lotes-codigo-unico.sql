-- Ejecutar primero esta consulta. Debe devolver cero filas antes del ALTER.
SELECT cod, COUNT(*) AS cantidad
FROM proceso_traspaso_lotes
GROUP BY cod
HAVING COUNT(*) > 1;

-- Protege el correlativo también si otro sistema escribe en esta tabla.
ALTER TABLE proceso_traspaso_lotes
    ADD UNIQUE KEY uq_proceso_traspaso_lote_cod (cod);
