-- MySQL 8.0.16+. Ejecutar sobre una copia local del esquema de Tilk.
-- Requiere users(id) y t_drives(id) BIGINT UNSIGNED, ambas InnoDB.
-- DDL aditivo. Si se interrumpe, ejecutar de nuevo en el mismo esquema.
SELECT VERSION() AS version_mysql, DATABASE() AS esquema;

CREATE TABLE IF NOT EXISTS chat_conversaciones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    usuario_a_id BIGINT UNSIGNED NOT NULL,
    usuario_b_id BIGINT UNSIGNED NOT NULL,
    ultima_actividad_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_chat_par (usuario_a_id, usuario_b_id),
    KEY ix_chat_a_actividad (usuario_a_id, ultima_actividad_at, id),
    KEY ix_chat_b_actividad (usuario_b_id, ultima_actividad_at, id),
    CONSTRAINT fk_chat_a FOREIGN KEY (usuario_a_id) REFERENCES users(id),
    CONSTRAINT fk_chat_b FOREIGN KEY (usuario_b_id) REFERENCES users(id),
    CONSTRAINT ck_chat_par CHECK (usuario_a_id < usuario_b_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_mensajes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    conversacion_id BIGINT UNSIGNED NOT NULL,
    autor_id BIGINT UNSIGNED NOT NULL,
    envio_uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    contenido TEXT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_chat_envio (autor_id, envio_uuid),
    KEY ix_chat_historial (conversacion_id, id),
    CONSTRAINT fk_chat_mensaje_conversacion FOREIGN KEY (conversacion_id) REFERENCES chat_conversaciones(id),
    CONSTRAINT fk_chat_mensaje_autor FOREIGN KEY (autor_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_confirmaciones (
    mensaje_id BIGINT UNSIGNED NOT NULL,
    usuario_id BIGINT UNSIGNED NOT NULL,
    recibido_at DATETIME(6) NULL,
    leido_at DATETIME(6) NULL,
    PRIMARY KEY (mensaje_id, usuario_id),
    KEY ix_chat_pendientes (usuario_id, leido_at, mensaje_id),
    CONSTRAINT fk_chat_conf_mensaje FOREIGN KEY (mensaje_id) REFERENCES chat_mensajes(id),
    CONSTRAINT fk_chat_conf_usuario FOREIGN KEY (usuario_id) REFERENCES users(id),
    CONSTRAINT ck_chat_conf_orden CHECK (
        leido_at IS NULL OR (recibido_at IS NOT NULL AND leido_at >= recibido_at)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tdrive_archivos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    t_drive_id BIGINT UNSIGNED NULL,
    cargado_por_id BIGINT UNSIGNED NOT NULL,
    origen ENUM('DRIVE', 'CHAT') NOT NULL,
    estado ENUM('PENDIENTE', 'VERIFICANDO', 'DISPONIBLE', 'RECHAZADO', 'EXPIRADO') NOT NULL DEFAULT 'PENDIENTE',
    nombre_original VARCHAR(255) NOT NULL,
    mime VARCHAR(127) NULL,
    bytes BIGINT UNSIGNED NULL,
    sha256 BINARY(32) NULL,
    bucket VARCHAR(63) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    clave_temporal VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    clave_original VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NULL,
    clave_miniatura VARCHAR(500) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ancho_px INT UNSIGNED NULL,
    alto_px INT UNSIGNED NULL,
    carga_expira_at DATETIME(6) NOT NULL,
    listo_at DATETIME(6) NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_tdrive_extension (t_drive_id),
    UNIQUE KEY uq_tdrive_temporal (bucket, clave_temporal),
    UNIQUE KEY uq_tdrive_original (bucket, clave_original),
    UNIQUE KEY uq_tdrive_miniatura (bucket, clave_miniatura),
    KEY ix_tdrive_cargas (estado, carga_expira_at),
    KEY ix_tdrive_listado (cargado_por_id, origen, estado, created_at, id),
    CONSTRAINT fk_tdrive_archivo_base FOREIGN KEY (t_drive_id) REFERENCES t_drives(id),
    CONSTRAINT fk_tdrive_archivo_usuario FOREIGN KEY (cargado_por_id) REFERENCES users(id),
    CONSTRAINT ck_tdrive_archivo_listo CHECK (
        estado <> 'DISPONIBLE' OR (
            t_drive_id IS NOT NULL AND clave_original IS NOT NULL AND mime IS NOT NULL
            AND bytes IS NOT NULL AND bytes > 0 AND sha256 IS NOT NULL AND listo_at IS NOT NULL
        )
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_adjuntos (
    mensaje_id BIGINT UNSIGNED NOT NULL,
    archivo_id BIGINT UNSIGNED NOT NULL,
    posicion SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (mensaje_id, posicion),
    UNIQUE KEY uq_chat_adjunto_archivo (archivo_id),
    CONSTRAINT fk_chat_adjunto_mensaje FOREIGN KEY (mensaje_id) REFERENCES chat_mensajes(id),
    CONSTRAINT fk_chat_adjunto_archivo FOREIGN KEY (archivo_id) REFERENCES tdrive_archivos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tdrive_compartidos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    archivo_id BIGINT UNSIGNED NOT NULL,
    destinatario_id BIGINT UNSIGNED NOT NULL,
    otorgado_por_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    revocado_at DATETIME(6) NULL,
    revocado_por_id BIGINT UNSIGNED NULL,
    permiso_activo TINYINT GENERATED ALWAYS AS (IF(revocado_at IS NULL, 1, NULL)) STORED,
    UNIQUE KEY uq_tdrive_permiso_activo (archivo_id, destinatario_id, permiso_activo),
    KEY ix_tdrive_compartidos_usuario (destinatario_id, revocado_at, created_at, id),
    CONSTRAINT fk_tdrive_comp_archivo FOREIGN KEY (archivo_id) REFERENCES tdrive_archivos(id),
    CONSTRAINT fk_tdrive_comp_dest FOREIGN KEY (destinatario_id) REFERENCES users(id),
    CONSTRAINT fk_tdrive_comp_otorgado FOREIGN KEY (otorgado_por_id) REFERENCES users(id),
    CONSTRAINT fk_tdrive_comp_revocado FOREIGN KEY (revocado_por_id) REFERENCES users(id),
    CONSTRAINT ck_tdrive_comp_revocado CHECK (
        (revocado_at IS NULL AND revocado_por_id IS NULL)
        OR (revocado_at IS NOT NULL AND revocado_por_id IS NOT NULL AND revocado_at >= created_at)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS chat_eventos_pendientes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    mensaje_id BIGINT UNSIGNED NOT NULL,
    usuario_destino_id BIGINT UNSIGNED NOT NULL,
    tipo ENUM('MENSAJE', 'RECIBIDO', 'LEIDO') NOT NULL,
    intentos INT UNSIGNED NOT NULL DEFAULT 0,
    disponible_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    enviado_at DATETIME(6) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_chat_evento (mensaje_id, usuario_destino_id, tipo),
    KEY ix_chat_evento_pendiente (enviado_at, disponible_at, id),
    CONSTRAINT fk_chat_evento_mensaje FOREIGN KEY (mensaje_id) REFERENCES chat_mensajes(id),
    CONSTRAINT fk_chat_evento_usuario FOREIGN KEY (usuario_destino_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
