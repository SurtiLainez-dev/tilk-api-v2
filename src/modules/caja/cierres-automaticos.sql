-- MySQL. Aplicar una sola vez en producción antes de iniciar el worker.
-- La conexión de NestJS ya utiliza -06:00.
SET SESSION time_zone = '-06:00';

ALTER TABLE cajas
  ADD COLUMN es_virtual TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN cierre_automatico TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN hora_cierre_automatico TIME NULL;

ALTER TABLE cierre_cajas
  ADD COLUMN tipo_cierre VARCHAR(12) NOT NULL DEFAULT 'MANUAL';

CREATE TABLE caja_cierre_cola (
  caja_id BIGINT UNSIGNED NOT NULL,
  fecha DATE NOT NULL,
  estado VARCHAR(16) NOT NULL DEFAULT 'pendiente',
  intentos INT UNSIGNED NOT NULL DEFAULT 0,
  proximo DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  error VARCHAR(500) NULL,
  alerta VARCHAR(255) NULL,
  cierre_id BIGINT UNSIGNED NULL,
  pdf VARCHAR(255) NULL,
  creado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  actualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (caja_id, fecha),
  UNIQUE KEY uq_cierre_trabajo (cierre_id),
  KEY ix_cierre_disponible (estado,proximo),
  FOREIGN KEY (caja_id) REFERENCES cajas(id)
) ENGINE=InnoDB;

START TRANSACTION;
UPDATE cajas SET es_virtual=1, cierre_automatico=1, hora_cierre_automatico='23:55:00'
WHERE (id=46 AND codigo='SL-ONL') OR (id=47 AND codigo='SL-CTBLD');

-- Una única carga inicial de los 120 días completos anteriores a hoy.
-- No se modifican los cierres previos ni las credenciales de las cajas.
INSERT INTO caja_cierre_cola (caja_id, fecha)
SELECT c.id, d.fecha
FROM cajas c CROSS JOIN (
  SELECT DATE_SUB(CURDATE(), INTERVAL (1+u.n+10*t.n) DAY) fecha
  FROM (SELECT 0 n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
    UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9) u
  CROSS JOIN (SELECT 0 n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
    UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
    UNION ALL SELECT 10 UNION ALL SELECT 11) t
) d
WHERE c.id IN (46,47) AND c.es_virtual=1 AND c.cierre_automatico=1
AND NOT EXISTS (SELECT 1 FROM cierre_cajas cc WHERE cc.cajas_id=c.id AND cc.fecha=d.fecha);
COMMIT;
