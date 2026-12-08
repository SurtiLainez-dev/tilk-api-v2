ALTER TABLE depositos_clientes
    MODIFY caja_id BIGINT UNSIGNED NULL,
    MODIFY user_id BIGINT UNSIGNED NULL,
    ADD COLUMN origen ENUM('CAJA', 'WHATSAPP') NOT NULL DEFAULT 'CAJA';

CREATE TABLE IF NOT EXISTS depositos_whatsapp_enlaces (
    token_hash BINARY(32) PRIMARY KEY,
    cliente_id BIGINT UNSIGNED NOT NULL,
    expira_at DATETIME NOT NULL,
    deposito_id BIGINT UNSIGNED NULL,
    INDEX idx_deposito_enlace_vigencia (expira_at),
    FOREIGN KEY (cliente_id) REFERENCES clientes(id),
    FOREIGN KEY (deposito_id) REFERENCES depositos_clientes(id)
) ENGINE=InnoDB;
