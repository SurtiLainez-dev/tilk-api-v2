-- Ejecutar una sola vez, antes de desplegar el backend.
ALTER TABLE sucursals
    ADD COLUMN is_contable_tk2 TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN empresa_contable_tk2_id BIGINT UNSIGNED NULL,
    ADD CONSTRAINT fk_sucursals_empresa_contable_tk2
        FOREIGN KEY (empresa_contable_tk2_id) REFERENCES datos_empresas(id);

-- Revisar los IDs antes de asignar sucursales a su empresa.
SELECT id, nombre, abreviatura, empresa_contable_tk2_id FROM sucursals ORDER BY id;
SELECT id FROM datos_empresas ORDER BY id;

-- Ejemplo. Sustituir 10 y 11 por las sucursales verificadas de la empresa 1.
-- UPDATE sucursals
-- SET empresa_contable_tk2_id = 1
-- WHERE id IN (10, 11) AND empresa_contable_tk2_id IS NULL;
