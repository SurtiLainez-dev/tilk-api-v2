-- Aplicar antes del borrado para preservar los tipos de gasto y sus comprobantes.
ALTER TABLE tk2_ct_tipos_gastos
    MODIFY COLUMN tk2_cuenta_id BIGINT UNSIGNED NULL;
