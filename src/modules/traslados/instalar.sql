CREATE TABLE traslados_internos (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 origen BIGINT UNSIGNED NOT NULL,
 destino BIGINT UNSIGNED NOT NULL,
 creador BIGINT UNSIGNED NOT NULL,
 fase VARCHAR(24) NOT NULL,
 envia BIGINT UNSIGNED NULL,
 conductor BIGINT UNSIGNED NULL,
 recibe BIGINT UNSIGNED NULL,
 fecha DATE NULL,
 motivo VARCHAR(500) NULL,
 motivo_traslado_id BIGINT UNSIGNED NULL,
 FOREIGN KEY (motivo_traslado_id) REFERENCES motivo_traslados(id),
 retorno_de BIGINT UNSIGNED NULL,
 creado DATETIME NOT NULL,
 actualizado DATETIME NOT NULL,
 UNIQUE (retorno_de),
 FOREIGN KEY (retorno_de) REFERENCES traslados_internos(id),
 INDEX (conductor,fase),
 INDEX (origen,fase),
 INDEX (destino,fase)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE traslado_lineas (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 traslado BIGINT UNSIGNED NOT NULL,
 articulo BIGINT UNSIGNED NOT NULL,
 remision BIGINT UNSIGNED NULL,
 serie VARCHAR(255) NULL,
 estado INT NOT NULL,
 cantidad INT NOT NULL,
 llevar INT NULL,
 motivo VARCHAR(500) NULL,
 detalle INT NULL,
 comentario VARCHAR(500) NULL,
 devolver INT NULL,
 revision VARCHAR(500) NULL,
 en_transito BIGINT UNSIGNED NULL,
 FOREIGN KEY (traslado) REFERENCES traslados_internos(id),
 UNIQUE (en_transito),
 UNIQUE (traslado,remision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE traslado_evidencias (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 traslado BIGINT UNSIGNED NOT NULL,
 linea BIGINT UNSIGNED NULL,
 autor BIGINT UNSIGNED NOT NULL,
 tipo VARCHAR(24) NOT NULL,
 ruta VARCHAR(255) NOT NULL,
 video INT NOT NULL,
 creado DATETIME NOT NULL,
 FOREIGN KEY (traslado) REFERENCES traslados_internos(id),
 FOREIGN KEY (linea) REFERENCES traslado_lineas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE traslado_historial (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 traslado BIGINT UNSIGNED NOT NULL,
 autor BIGINT UNSIGNED NOT NULL,
 accion VARCHAR(24) NOT NULL,
 creado DATETIME NOT NULL,
 FOREIGN KEY (traslado) REFERENCES traslados_internos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
