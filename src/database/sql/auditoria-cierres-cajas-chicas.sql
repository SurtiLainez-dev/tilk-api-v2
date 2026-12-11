ALTER TABLE tk2_ct_movimientos_caja_chica
    ADD COLUMN revisado_at DATETIME NULL,
    ADD COLUMN revisado_user_at BIGINT UNSIGNED NULL,
    ADD CONSTRAINT fk_tk2_mov_cch_auditor FOREIGN KEY (revisado_user_at) REFERENCES users(id);

CREATE TABLE tk2_ct_cierres_caja_chica (
    asignacion_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    empresa_id BIGINT UNSIGNED NOT NULL,
    caja_general_id BIGINT UNSIGNED NOT NULL,
    partida_id BIGINT UNSIGNED NULL,
    sobrante DECIMAL(18,2) NOT NULL,
    comentario VARCHAR(500) NOT NULL,
    cerrado_por BIGINT UNSIGNED NOT NULL,
    cerrado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (empresa_id, asignacion_id) REFERENCES tk2_ct_movimientos_caja_chica(empresa_id, id),
    FOREIGN KEY (empresa_id, partida_id) REFERENCES tk2_ct_partidas(empresa_id, id),
    FOREIGN KEY (caja_general_id) REFERENCES cajas(id),
    FOREIGN KEY (cerrado_por) REFERENCES users(id)
) ENGINE=InnoDB;
