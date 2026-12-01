ALTER TABLE depositos_clientes
  DROP FOREIGN KEY depositos_clientes_venta_id_foreign,
  MODIFY venta_id BIGINT UNSIGNED NULL,
  ADD cliente_id BIGINT UNSIGNED NULL,
  ADD banco_id BIGINT UNSIGNED NULL,
  ADD operacion_uuid CHAR(36) NULL,
  ADD operacion_hash CHAR(64) NULL,
  ADD UNIQUE KEY uq_deposito_operacion (operacion_uuid),
  ADD KEY idx_deposito_fecha (fecha_deposito),
  ADD KEY idx_deposito_cliente_fecha (cliente_id, fecha_deposito),
  ADD CONSTRAINT fk_deposito_venta FOREIGN KEY (venta_id) REFERENCES ventas(id),
  ADD CONSTRAINT fk_deposito_cliente FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  ADD CONSTRAINT fk_deposito_cuenta_banco FOREIGN KEY (banco_id) REFERENCES cuenta_bancos(id);

ALTER TABLE nota_credito_clientes
  MODIFY referencia VARCHAR(100) NULL,
  ADD deposito_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_ncc_deposito FOREIGN KEY (deposito_id) REFERENCES depositos_clientes(id);

INSERT INTO tipo_nota_creditos (id, nombre)
SELECT 12, 'CREDITO - DEPOSITO'
WHERE NOT EXISTS (SELECT 1 FROM tipo_nota_creditos WHERE id = 12);
