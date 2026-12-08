CREATE TABLE IF NOT EXISTS promesa_pagos (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    venta_id BIGINT UNSIGNED NOT NULL,
    cliente_id BIGINT UNSIGNED NOT NULL,
    origen ENUM('WHATSAPP', 'SISTEMA') NOT NULL,
    usuario_id BIGINT UNSIGNED NULL,
    recibo_id BIGINT UNSIGNED NULL,
    fecha_anterior DATE NULL,
    proxima_gestion DATE NOT NULL,
    fecha_registro DATE NOT NULL,
    fecha_pago DATE NULL,
    estado ENUM('PENDIENTE', 'PAGADA', 'VENCIDA', 'CANCELADA', 'REPROGRAMADA') NOT NULL DEFAULT 'PENDIENTE',
    observacion_creador TEXT NULL,
    observacion_cobrador TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_promesa_cliente_mes (cliente_id, origen, fecha_registro),
    INDEX idx_promesa_venta_estado (venta_id, estado, proxima_gestion)
) ENGINE=InnoDB;

SET @tilk_ddl = IF(
    EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'consultas_saldo_whatsapp' AND column_name = 'venta_id'
    ),
    'DO 0',
    'ALTER TABLE consultas_saldo_whatsapp ADD COLUMN venta_id BIGINT UNSIGNED NULL'
);
PREPARE tilk_promesas_ddl FROM @tilk_ddl;
EXECUTE tilk_promesas_ddl;
DEALLOCATE PREPARE tilk_promesas_ddl;

CREATE OR REPLACE VIEW promesa_pagos_estado AS
SELECT p.*,
       CASE
           WHEN p.estado = 'PENDIENTE'
                AND p.proxima_gestion < DATE(UTC_TIMESTAMP() - INTERVAL 6 HOUR)
           THEN 'VENCIDA'
           ELSE p.estado
       END AS estado_actual
FROM promesa_pagos p;
