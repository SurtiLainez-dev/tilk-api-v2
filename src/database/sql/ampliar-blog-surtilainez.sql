-- Ejecutar en la misma base de datos de web_publicaciones. MySQL 8.
CREATE TABLE IF NOT EXISTS web_publicacion_extras (
    publicacion_id BIGINT UNSIGNED NOT NULL,
    recursos JSON NOT NULL,
    productos JSON NOT NULL,
    ubicacion JSON NULL,
    comentarios_habilitados TINYINT(1) NOT NULL DEFAULT 0,
    PRIMARY KEY (publicacion_id),
    CONSTRAINT fk_web_blog_extras_publicacion FOREIGN KEY (publicacion_id)
        REFERENCES web_publicaciones (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS web_publicacion_comentarios (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    publicacion_id BIGINT UNSIGNED NOT NULL,
    nombre VARCHAR(80) NOT NULL,
    mensaje VARCHAR(1500) NOT NULL,
    estado ENUM('PENDIENTE', 'APROBADO', 'OCULTO') NOT NULL DEFAULT 'PENDIENTE',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX ix_web_blog_comentarios (publicacion_id, estado, id),
    CONSTRAINT fk_web_blog_comentarios_publicacion FOREIGN KEY (publicacion_id)
        REFERENCES web_publicaciones (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4;
