-- Ejecutar en la base de TILK antes de publicar API y frontend.
-- Los valores heredados se conservan para compatibilidad con lectores existentes.
ALTER TABLE proceso_traspasos MODIFY COLUMN estado ENUM (
    'CREADO', 'NO PROCEDE - VENTA NO CANCELADA', 'NO PROCEDE - FALTA DOCUMENTACION',
    'CASO ENVIADO', 'CASO RETORNADO EXITOSAMENTE', 'CASO ENVIADO AL IP', 'LISTO PARA ENTREGA',
    'ENTREGADO', 'REENVIADO', 'TRASPASO RECIBIDO', 'ENVIADO AL NOTARIO',
    'ENVIADO AL BUFETE LAINEZ', 'RETORNADO DEL BUFETE LAINEZ', 'RETORNADO DEL NOTARIO',
    'BUFETE LAINEZ - EN ESPERA DE INSCRIPCION', 'ENVIADO A INSCRIPCION', 'RETORNADO DE INSCRIPCION',
    'DOCUMENTOS COMPLETADOS - BUFETE LAINEZ', 'EN DISTRIBUCION AL PISO DE VENTA'
) NOT NULL;

CREATE TABLE IF NOT EXISTS proceso_traspaso_movimientos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    proceso_traspaso_id BIGINT UNSIGNED NOT NULL,
    estado_anterior VARCHAR(80) NOT NULL,
    estado_nuevo VARCHAR(80) NOT NULL,
    usuario VARCHAR(255) NULL,
    motivo VARCHAR(2000) NULL,
    ocurrido_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_traspaso_movimientos (proceso_traspaso_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @agregar_fecha_notario = (
    SELECT IF(COUNT(*) = 0,
              'ALTER TABLE proceso_traspaso_lotes ADD COLUMN fecha_enviado_notario DATE NULL',
              'SELECT 1')
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'proceso_traspaso_lotes'
      AND column_name = 'fecha_enviado_notario'
);
PREPARE agregar_fecha_notario FROM @agregar_fecha_notario;
EXECUTE agregar_fecha_notario;
DEALLOCATE PREPARE agregar_fecha_notario;

START TRANSACTION;

-- Se migra la equivalencia confirmada. La fecha de la migración no sustituye al envío original.
INSERT INTO proceso_traspaso_movimientos
    (proceso_traspaso_id, estado_anterior, estado_nuevo, motivo)
SELECT id, estado, 'ENVIADO AL BUFETE LAINEZ', 'Equivalencia del estado heredado CASO ENVIADO'
FROM proceso_traspasos
WHERE estado = 'CASO ENVIADO';

UPDATE proceso_traspasos
SET estado = 'ENVIADO AL BUFETE LAINEZ', updated_at = updated_at
WHERE estado = 'CASO ENVIADO';

COMMIT;

SELECT estado, COUNT(*) AS expedientes
FROM proceso_traspasos
GROUP BY estado
ORDER BY estado;
