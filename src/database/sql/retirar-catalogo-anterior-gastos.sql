-- Ejecutar en una misma sesión. Sustituir NULL por el ID de la empresa.
SET @empresa_catalogo_gastos = NULL;

DROP TEMPORARY TABLE IF EXISTS tk2_retiro_catalogo_gastos;
CREATE TEMPORARY TABLE tk2_retiro_catalogo_gastos (
    id BIGINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB;

START TRANSACTION;
SELECT id FROM datos_empresas WHERE id = @empresa_catalogo_gastos FOR UPDATE;

INSERT INTO tk2_retiro_catalogo_gastos (id)
WITH RECURSIVE catalogo_anterior AS (
    SELECT c.id, c.empresa_id
    FROM tk2_ct_cuentas c
    JOIN tk2_ct_cuentas grupo ON grupo.id = c.padre_id AND grupo.empresa_id = c.empresa_id
    WHERE c.empresa_id = @empresa_catalogo_gastos
      AND grupo.clase = 'GASTO' AND grupo.codigo IN ('6.1', '6.2')
      AND c.clase = 'GASTO' AND c.rol_catalogo_gastos IS NULL
    UNION ALL
    SELECT hija.id, hija.empresa_id
    FROM tk2_ct_cuentas hija
    JOIN catalogo_anterior padre ON padre.id = hija.padre_id AND padre.empresa_id = hija.empresa_id
    WHERE hija.clase = 'GASTO' AND hija.rol_catalogo_gastos IS NULL
)
SELECT id FROM catalogo_anterior;

-- Revisar los códigos y nombres antes de confirmar.
SELECT c.codigo, c.nombre
FROM tk2_ct_cuentas c
JOIN tk2_retiro_catalogo_gastos r ON r.id = c.id
WHERE c.empresa_id = @empresa_catalogo_gastos
ORDER BY c.codigo;

UPDATE tk2_ct_cuentas c
JOIN tk2_retiro_catalogo_gastos r ON r.id = c.id
SET c.rol_catalogo_gastos = 'RETIRADA'
WHERE c.empresa_id = @empresa_catalogo_gastos;

-- Tras revisar el resultado, ejecutar COMMIT; o ROLLBACK; en esta sesión.
