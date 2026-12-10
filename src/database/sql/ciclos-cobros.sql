CREATE TABLE cob_ciclos (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    portafolio_id BIGINT UNSIGNED NOT NULL,
    supervisor_id BIGINT UNSIGNED NOT NULL,
    fecha_inicio DATE NOT NULL,
    fecha_fin DATE NOT NULL,
    comentarios TEXT NOT NULL,
    metas JSON NOT NULL,
    apertura JSON NOT NULL,
    abierto_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    cerrado_at DATETIME(6) NULL,
    cierre JSON NULL,
    portafolio_activo BIGINT UNSIGNED GENERATED ALWAYS AS
        (CASE WHEN cerrado_at IS NULL THEN portafolio_id END) STORED,
    UNIQUE KEY uq_cob_ciclo_activo (portafolio_activo),
    KEY idx_cob_ciclos_portafolio (portafolio_id, fecha_inicio)
) ENGINE=InnoDB;

CREATE TABLE cob_ciclo_abonos (
    ciclo_id BIGINT UNSIGNED NOT NULL,
    recibo_id BIGINT UNSIGNED NOT NULL,
    pago_id BIGINT UNSIGNED NOT NULL,
    capital DECIMAL(16,2) NOT NULL,
    total DECIMAL(16,2) NOT NULL,
    PRIMARY KEY (ciclo_id, recibo_id, pago_id)
) ENGINE=InnoDB;
