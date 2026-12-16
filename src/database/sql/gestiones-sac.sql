-- Ejecutar primero en la base de Tilk (MySQL).
CREATE TABLE IF NOT EXISTS sac_gestion_preguntas (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  texto VARCHAR(400) NOT NULL,
  tipo ENUM('estrellas','opcion','texto') NOT NULL,
  opciones JSON NULL,
  requerida BOOLEAN NOT NULL DEFAULT TRUE,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  orden INT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sac_gestiones (
  venta_id BIGINT UNSIGNED PRIMARY KEY,
  factura_id BIGINT UNSIGNED NOT NULL,
  fecha_venta DATE NOT NULL,
  sucursal_id BIGINT UNSIGNED NOT NULL,
  estado ENUM('pendiente','en_curso','realizada') NOT NULL DEFAULT 'pendiente',
  agente_id BIGINT UNSIGNED NULL,
  reserva_hasta DATETIME NULL,
  cuestionario JSON NULL,
  respuestas JSON NULL,
  finalizada_at DATETIME NULL,
  creado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_sac_bandeja (estado, fecha_venta, venta_id),
  KEY ix_sac_fecha (fecha_venta, venta_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sac_gestion_intentos (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  venta_id BIGINT UNSIGNED NOT NULL,
  agente_id BIGINT UNSIGNED NOT NULL,
  resultado ENUM('no_contesto','sin_telefono','completada') NOT NULL,
  creado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_sac_intentos_venta (venta_id, id),
  FOREIGN KEY (venta_id) REFERENCES sac_gestiones(venta_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sac_gestion_cortes (
  fecha DATE PRIMARY KEY,
  registradas INT UNSIGNED NOT NULL,
  ejecutado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO sac_gestion_preguntas (id,texto,tipo,opciones,requerida,orden) VALUES
(1,'¿Le dieron la bienvenida y se presentaron al recibirle?','opcion',JSON_ARRAY('Sí','No'),TRUE,10),
(2,'¿Cómo califica la atención recibida?','estrellas',NULL,TRUE,20),
(3,'¿En qué medida respondieron todas sus preguntas?','estrellas',NULL,TRUE,30),
(4,'¿Cómo califica la limpieza del piso de venta?','estrellas',NULL,TRUE,40),
(5,'¿Le explicaron si su artículo tiene garantía?','opcion',JSON_ARRAY('Sí','No'),TRUE,50),
(6,'¿Le explicaron cómo solicitar el permiso para circular sin placa?','opcion',JSON_ARRAY('Sí','No','No aplica'),TRUE,60),
(7,'¿Le explicaron los métodos de pago disponibles?','opcion',JSON_ARRAY('Sí','No'),TRUE,70),
(8,'¿Cómo califica el proceso desde la compra hasta la entrega de su artículo?','estrellas',JSON_ARRAY('Pendiente de entrega'),TRUE,80),
(9,'¿Recomendaría a SL a sus amigos, vecinos y familiares?','opcion',JSON_ARRAY('Sí','No'),TRUE,90),
(10,'¿Qué comentario o sugerencia nos daría para mejorar la atención?','texto',NULL,FALSE,100)
ON DUPLICATE KEY UPDATE id=sac_gestion_preguntas.id;

-- La fuente conserva la factura original. La PK de venta evita duplicados incluso con ejecuciones simultáneas.
CREATE OR REPLACE SQL SECURITY INVOKER VIEW sac_gestion_facturas_fuente AS
SELECT f.id AS factura_id, f.venta_id, f.fecha AS fecha_venta, f.sucursal_id
FROM factura_ventas f JOIN ventas v ON v.id=f.venta_id;
-- Cola de correos del corte nocturno. La carga histórica no agrega avisos.
CREATE TABLE IF NOT EXISTS sac_gestion_correos (
  fecha DATE PRIMARY KEY,
  cantidad INT UNSIGNED NOT NULL,
  enviado_at DATETIME NULL,
  FOREIGN KEY (fecha) REFERENCES sac_gestion_cortes(fecha)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
