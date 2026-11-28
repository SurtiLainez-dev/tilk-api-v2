-- Ejecutar una sola vez, después del motor contable y de Tipos de Gastos TK2.
-- NULL conserva la compatibilidad con las altas que hace el sistema original.
ALTER TABLE caja_chicas
    ADD COLUMN slug VARCHAR(36) NULL,
    ADD UNIQUE KEY uq_caja_chicas_slug (slug);

UPDATE caja_chicas SET slug = CONCAT('caja-', id) WHERE slug IS NULL;

CREATE TABLE tk2_ct_gastos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    empresa_id BIGINT UNSIGNED NOT NULL,
    caja_chica_id BIGINT UNSIGNED NOT NULL,
    tipo_gasto_id BIGINT UNSIGNED NOT NULL,
    proveedor_id BIGINT UNSIGNED NULL,
    partida_id BIGINT UNSIGNED NOT NULL,
    fecha DATE NOT NULL,
    detalle VARCHAR(500) NOT NULL,
    comprobante VARCHAR(500) NULL,
    importe DECIMAL(18,2) NOT NULL,
    estado ENUM('REGISTRADO','REVERTIDO') NOT NULL DEFAULT 'REGISTRADO',
    revisado_por BIGINT UNSIGNED NULL,
    revisado_at DATETIME NULL,
    comentario_revision VARCHAR(500) NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_tk2_gasto_partida (empresa_id, partida_id),
    UNIQUE KEY uq_tk2_gasto_empresa_id (empresa_id, id),
    KEY ix_tk2_gasto_caja_fecha (empresa_id, caja_chica_id, fecha),
    CONSTRAINT fk_tk2_gasto_empresa FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
    CONSTRAINT fk_tk2_gasto_caja FOREIGN KEY (caja_chica_id) REFERENCES caja_chicas(id),
    CONSTRAINT fk_tk2_gasto_tipo FOREIGN KEY (tipo_gasto_id) REFERENCES tk2_ct_tipos_gastos(id),
    CONSTRAINT fk_tk2_gasto_proveedor FOREIGN KEY (proveedor_id) REFERENCES proveedors(id),
    CONSTRAINT fk_tk2_gasto_partida FOREIGN KEY (empresa_id, partida_id) REFERENCES tk2_ct_partidas(empresa_id, id),
    CONSTRAINT fk_tk2_gasto_revisor FOREIGN KEY (revisado_por) REFERENCES users(id),
    CONSTRAINT fk_tk2_gasto_registrador FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tk2_ct_movimientos_caja_chica (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    empresa_id BIGINT UNSIGNED NOT NULL,
    caja_chica_id BIGINT UNSIGNED NOT NULL,
    caja_general_id BIGINT UNSIGNED NULL,
    gasto_id BIGINT UNSIGNED NULL,
    partida_id BIGINT UNSIGNED NOT NULL,
    movimiento_original_id BIGINT UNSIGNED NULL,
    tipo ENUM('ASIGNACION_INICIAL','AUMENTO','GASTO','REVERSION') NOT NULL,
    importe DECIMAL(18,2) NOT NULL,
    saldo_anterior DECIMAL(18,2) NOT NULL,
    saldo_posterior DECIMAL(18,2) NOT NULL,
    fecha DATE NOT NULL,
    observacion VARCHAR(500) NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_tk2_mov_cch_partida (empresa_id, partida_id),
    UNIQUE KEY uq_tk2_mov_cch_empresa_id (empresa_id, id),
    UNIQUE KEY uq_tk2_mov_cch_reversion (empresa_id, movimiento_original_id),
    KEY ix_tk2_mov_cch_caja_fecha (empresa_id, caja_chica_id, fecha, id),
    CONSTRAINT fk_tk2_mov_cch_empresa FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
    CONSTRAINT fk_tk2_mov_cch_fondo FOREIGN KEY (caja_chica_id) REFERENCES caja_chicas(id),
    CONSTRAINT fk_tk2_mov_cch_caja_general FOREIGN KEY (caja_general_id) REFERENCES cajas(id),
    CONSTRAINT fk_tk2_mov_cch_gasto FOREIGN KEY (empresa_id, gasto_id) REFERENCES tk2_ct_gastos(empresa_id, id),
    CONSTRAINT fk_tk2_mov_cch_partida FOREIGN KEY (empresa_id, partida_id) REFERENCES tk2_ct_partidas(empresa_id, id),
    CONSTRAINT fk_tk2_mov_cch_original FOREIGN KEY (empresa_id, movimiento_original_id)
        REFERENCES tk2_ct_movimientos_caja_chica(empresa_id, id),
    CONSTRAINT fk_tk2_mov_cch_usuario FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
