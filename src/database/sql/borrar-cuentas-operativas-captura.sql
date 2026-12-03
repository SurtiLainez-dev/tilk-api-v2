-- Selecciona el esquema contable. Ejecuta el archivo como script completo.
-- La llamada final primero muestra una vista previa.
DELIMITER $$

DROP PROCEDURE IF EXISTS tk2_borrar_cuentas_gasto_6_1_01_a_14$$
CREATE PROCEDURE tk2_borrar_cuentas_gasto_6_1_01_a_14(
    IN empresa_objetivo BIGINT UNSIGNED,
    IN confirmar_borrado BOOLEAN
)
BEGIN
    DECLARE profundidad_actual INT;
    DECLARE bloqueadas INT DEFAULT 0;
    DECLARE desvinculados INT DEFAULT 0;
    DECLARE eliminadas INT DEFAULT 0;
    DECLARE empresa_bloqueada BIGINT UNSIGNED DEFAULT NULL;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        DROP TEMPORARY TABLE IF EXISTS tk2_cuentas_gasto_a_borrar;
        RESIGNAL;
    END;

    DROP TEMPORARY TABLE IF EXISTS tk2_cuentas_gasto_a_borrar;
    CREATE TEMPORARY TABLE tk2_cuentas_gasto_a_borrar (
        id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        profundidad INT NOT NULL
    ) ENGINE=InnoDB;

    START TRANSACTION;
    SELECT id INTO empresa_bloqueada FROM datos_empresas
    WHERE id = empresa_objetivo FOR UPDATE;
    IF empresa_bloqueada IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Indica el ID de una empresa existente.';
    END IF;

    INSERT INTO tk2_cuentas_gasto_a_borrar (id, profundidad)
    WITH RECURSIVE arbol AS (
        SELECT c.id, 0 AS profundidad
        FROM tk2_ct_cuentas c
        JOIN tk2_ct_cuentas padre ON padre.id = c.padre_id AND padre.empresa_id = c.empresa_id
        WHERE c.empresa_id = empresa_objetivo AND padre.codigo = '6.1'
          AND c.clase = 'GASTO'
          AND c.codigo IN (
            '6.1.01', '6.1.02', '6.1.03', '6.1.04', '6.1.05', '6.1.06', '6.1.07',
            '6.1.08', '6.1.09', '6.1.10', '6.1.11', '6.1.12', '6.1.13', '6.1.14'
          )
        UNION ALL
        SELECT hija.id, arbol.profundidad + 1
        FROM tk2_ct_cuentas hija
        JOIN arbol ON arbol.id = hija.padre_id
        WHERE hija.empresa_id = empresa_objetivo
    )
    SELECT id, profundidad FROM arbol;

    SELECT c.codigo, c.nombre, destino.profundidad,
           (SELECT COUNT(*) FROM tk2_ct_tipos_gastos t
            WHERE t.empresa_id = c.empresa_id AND t.tk2_cuenta_id = c.id) AS tipos_vinculados,
           (SELECT COUNT(*) FROM tk2_ct_movimientos m
            WHERE m.empresa_id = c.empresa_id AND m.cuenta_id = c.id) AS movimientos,
           (SELECT COUNT(*) FROM tk2_ct_configuraciones cfg
            WHERE cfg.empresa_id = c.empresa_id AND cfg.cuenta_id = c.id) AS configuraciones
    FROM tk2_cuentas_gasto_a_borrar destino
    JOIN tk2_ct_cuentas c ON c.id = destino.id AND c.empresa_id = empresa_objetivo
    ORDER BY c.codigo;

    IF confirmar_borrado = TRUE THEN
        SELECT COUNT(*) INTO bloqueadas
        FROM tk2_cuentas_gasto_a_borrar destino
        WHERE EXISTS (SELECT 1 FROM tk2_ct_movimientos m
                      WHERE m.empresa_id = empresa_objetivo AND m.cuenta_id = destino.id)
           OR EXISTS (SELECT 1 FROM tk2_ct_configuraciones cfg
                      WHERE cfg.empresa_id = empresa_objetivo AND cfg.cuenta_id = destino.id);

        IF bloqueadas > 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Hay cuentas referenciadas. Revisa los vínculos antes de borrar.';
        END IF;

        IF EXISTS (
            SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS
            WHERE UNIQUE_CONSTRAINT_SCHEMA = DATABASE()
              AND REFERENCED_TABLE_NAME = 'tk2_ct_cuentas'
              AND NOT (CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'tk2_ct_cuentas')
              AND DELETE_RULE IN ('CASCADE', 'SET NULL', 'SET DEFAULT')
        ) THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'El esquema tiene referencias con borrado en cascada o desvinculación automática.';
        END IF;

        UPDATE tk2_ct_tipos_gastos t
        JOIN tk2_cuentas_gasto_a_borrar destino ON destino.id = t.tk2_cuenta_id
        SET t.tk2_cuenta_id = NULL
        WHERE t.empresa_id = empresa_objetivo;
        SET desvinculados = ROW_COUNT();

        SELECT MAX(profundidad) INTO profundidad_actual FROM tk2_cuentas_gasto_a_borrar;
        WHILE profundidad_actual >= 0 DO
            DELETE c FROM tk2_ct_cuentas c
            JOIN tk2_cuentas_gasto_a_borrar destino ON destino.id = c.id
            WHERE c.empresa_id = empresa_objetivo AND destino.profundidad = profundidad_actual;
            SET eliminadas = eliminadas + ROW_COUNT();
            SET profundidad_actual = profundidad_actual - 1;
        END WHILE;

        COMMIT;
        SELECT eliminadas AS cuentas_eliminadas, desvinculados AS tipos_de_gasto_sin_cuenta;
    ELSE
        ROLLBACK;
    END IF;
    DROP TEMPORARY TABLE IF EXISTS tk2_cuentas_gasto_a_borrar;
END$$

DELIMITER ;

-- Identifica la empresa y luego ejecuta la vista previa por separado.
SELECT empresa_id, COUNT(*) AS cuentas_encontradas
FROM tk2_ct_cuentas
WHERE clase = 'GASTO' AND codigo IN (
    '6.1.01', '6.1.02', '6.1.03', '6.1.04', '6.1.05', '6.1.06', '6.1.07',
    '6.1.08', '6.1.09', '6.1.10', '6.1.11', '6.1.12', '6.1.13', '6.1.14'
)
GROUP BY empresa_id;

-- CALL tk2_borrar_cuentas_gasto_6_1_01_a_14(ID_EMPRESA, FALSE);
-- CALL tk2_borrar_cuentas_gasto_6_1_01_a_14(ID_EMPRESA, TRUE);
