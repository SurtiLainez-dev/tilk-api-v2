-- MySQL. Ejecutar una vez en Tilk antes de activar NestJS.
-- DDL hace commit implícito. Respaldar y revisar los resultados previos.
SELECT p.id, p.cod FROM politica_garantias p
LEFT JOIN contacto_proveedors c ON c.id = p.contacto_proveedor_id
LEFT JOIN proveedors pr ON pr.id = c.proveedor_id
WHERE pr.id IS NULL;
-- La consulta anterior debe devolver cero filas.
ALTER TABLE contacto_proveedors
  ADD UNIQUE KEY uq_contacto_proveedor (id, proveedor_id);
ALTER TABLE politica_garantias ADD COLUMN proveedor_id BIGINT UNSIGNED NULL;
UPDATE politica_garantias p JOIN contacto_proveedors c ON c.id = p.contacto_proveedor_id
SET p.proveedor_id = c.proveedor_id;
ALTER TABLE politica_garantias
  MODIFY proveedor_id BIGINT UNSIGNED NOT NULL,
  ADD UNIQUE KEY uq_politica_proveedor (id, proveedor_id),
  ADD CONSTRAINT fk_pg_proveedor FOREIGN KEY (proveedor_id) REFERENCES proveedors(id),
  ADD CONSTRAINT fk_pg_contacto_proveedor FOREIGN KEY (contacto_proveedor_id, proveedor_id)
    REFERENCES contacto_proveedors(id, proveedor_id);

CREATE TABLE politica_garantia_versiones (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  politica_id BIGINT UNSIGNED NOT NULL,
  numero INT UNSIGNED NOT NULL,
  meses SMALLINT UNSIGNED NOT NULL,
  aplica_desde DATE NOT NULL,
  estado ENUM('BORRADOR','PUBLICADA') NOT NULL,
  nombre VARCHAR(150) NOT NULL,
  pdf_proveedor VARCHAR(255) NULL,
  contenido JSON NOT NULL,
  articulos JSON NOT NULL,
  autor_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pgv_numero (politica_id, numero),
  KEY ix_pgv_vigencia (politica_id, estado, aplica_desde, numero),
  CONSTRAINT fk_pgv_politica FOREIGN KEY (politica_id) REFERENCES politica_garantias(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE politica_garantia_articulos (
  proveedor_id BIGINT UNSIGNED NOT NULL,
  articulo_id BIGINT UNSIGNED NOT NULL,
  politica_id BIGINT UNSIGNED NOT NULL,
  aplica_desde DATE NOT NULL,
  PRIMARY KEY (proveedor_id, articulo_id),
  CONSTRAINT fk_pga_politica_proveedor FOREIGN KEY (politica_id, proveedor_id)
    REFERENCES politica_garantias(id, proveedor_id),
  CONSTRAINT fk_pga_articulo FOREIGN KEY (articulo_id) REFERENCES articulos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE venta_articulo_garantias (
  linea_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  version_id BIGINT UNSIGNED NOT NULL,
  factura_proveedor_id BIGINT UNSIGNED NOT NULL,
  emitido_por BIGINT UNSIGNED NOT NULL,
  fecha_venta DATE NOT NULL,
  vence DATE NOT NULL,
  datos JSON NOT NULL,
  firmada_key VARCHAR(255) NULL,
  firmada_fecha DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vag_linea FOREIGN KEY (linea_id) REFERENCES facturas_contados(id),
  CONSTRAINT fk_vag_version FOREIGN KEY (version_id) REFERENCES politica_garantia_versiones(id),
  CONSTRAINT fk_vag_factura FOREIGN KEY (factura_proveedor_id) REFERENCES factura_proveedors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
