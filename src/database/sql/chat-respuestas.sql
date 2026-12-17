CREATE TABLE IF NOT EXISTS chat_respuestas (
    mensaje_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    original_id BIGINT UNSIGNED NOT NULL,
    CONSTRAINT fk_chat_respuesta_mensaje FOREIGN KEY (mensaje_id) REFERENCES chat_mensajes(id) ON DELETE CASCADE,
    CONSTRAINT fk_chat_respuesta_original FOREIGN KEY (original_id) REFERENCES chat_mensajes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
