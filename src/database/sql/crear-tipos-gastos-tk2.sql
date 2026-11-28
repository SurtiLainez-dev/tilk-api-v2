-- Ejecutar después del esquema del motor contable.
CREATE TABLE tk2_ct_tipos_gastos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    empresa_id BIGINT UNSIGNED NOT NULL,
    sucursal_id BIGINT UNSIGNED NOT NULL,
    tk2_cuenta_id BIGINT UNSIGNED NOT NULL,
    nombre VARCHAR(120) NOT NULL,
    detalle VARCHAR(500) NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_tk2_tipo_gasto_cuenta (empresa_id, tk2_cuenta_id),
    KEY ix_tk2_tipo_gasto_sucursal (empresa_id, sucursal_id),
    CONSTRAINT fk_tk2_tipo_gasto_empresa FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
    CONSTRAINT fk_tk2_tipo_gasto_sucursal FOREIGN KEY (sucursal_id) REFERENCES sucursals(id),
    CONSTRAINT fk_tk2_tipo_gasto_cuenta FOREIGN KEY (empresa_id, tk2_cuenta_id)
        REFERENCES tk2_ct_cuentas(empresa_id, id),
    CONSTRAINT fk_tk2_tipo_gasto_creador FOREIGN KEY (created_by) REFERENCES users(id),
    CONSTRAINT fk_tk2_tipo_gasto_editor FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
