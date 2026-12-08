CREATE TABLE IF NOT EXISTS tilk_inscripciones_navegador (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    dispositivo_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    creado_por BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    origen VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    estado ENUM('INVITADO','PENDIENTE','AUTORIZADO','REVOCADO') NOT NULL DEFAULT 'INVITADO',
    clave_publica VARCHAR(256) CHARACTER SET ascii COLLATE ascii_bin NULL,
    navegador VARCHAR(255) NULL,
    expira_at DATETIME NOT NULL,
    registrado_at DATETIME NULL,
    autorizado_at DATETIME NULL,
    INDEX idx_inscripciones_dispositivo (dispositivo_id, user_id, origen),
    FOREIGN KEY (dispositivo_id) REFERENCES dispositivos(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tilk_pruebas_navegador (
    reto_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    inscripcion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expira_at DATETIME NOT NULL,
    INDEX idx_pruebas_expira (expira_at),
    FOREIGN KEY (inscripcion_id) REFERENCES tilk_inscripciones_navegador(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tilk_sesiones_navegador (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    inscripcion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expira_at DATETIME NOT NULL,
    INDEX idx_sesiones_navegador_expira (expira_at),
    FOREIGN KEY (inscripcion_id) REFERENCES tilk_inscripciones_navegador(id) ON DELETE CASCADE
) ENGINE=InnoDB;
