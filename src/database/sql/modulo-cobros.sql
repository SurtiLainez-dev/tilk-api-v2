ALTER TABLE cob_segmentos
    ADD COLUMN mensaje_whatsapp TEXT NULL,
    ADD COLUMN guion_llamada TEXT NULL;

ALTER TABLE cob_gestions
    ADD COLUMN operacion_uuid CHAR(36) NULL,
    ADD UNIQUE KEY uq_cob_gestion_operacion (operacion_uuid);
