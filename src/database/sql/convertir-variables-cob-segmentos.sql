-- MySQL. Convierte las plantillas de cobro revisadas conservando su redacción.
START TRANSACTION;

UPDATE cob_segmentos
SET mensaje_whatsapp = REPLACE(REPLACE(REPLACE(REPLACE(
    mensaje_whatsapp, '{{1}}', '{{cliente}}'), '{{2}}', '{{cuenta}}'),
    '{{3}}', '{{cuota}}'), '{{4}}', '{{fecha_pago}}')
WHERE id = 1 AND inicio = 0
  AND mensaje_whatsapp LIKE '%próxima cuota%{{3}}%{{4}}%';

UPDATE cob_segmentos
SET guion_llamada = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
    guion_llamada, '{{1}}', '{{cliente}}'), '{{2}}', '{{cuenta}}'),
    '{{3}}', '{{cuota}}'), '{{4}}', '{{fecha_pago}}'), '{{5}}', '{{asesor}}')
WHERE id = 1 AND inicio = 0
  AND guion_llamada LIKE '%fecha de vencimiento el {{4}}%';

UPDATE cob_segmentos
SET mensaje_whatsapp = REPLACE(REPLACE(REPLACE(REPLACE(
    mensaje_whatsapp, '{{1}}', '{{cliente}}'), '{{2}}', '{{cuenta}}'),
    '{{3}}', '{{saldo_vencido}}'), '{{4}}', '{{dias_mora}}')
WHERE id BETWEEN 2 AND 16 AND inicio > 0
  AND mensaje_whatsapp LIKE '%saldo vencido%{{3}}%{{4}}%días de mora%';

UPDATE cob_segmentos
SET guion_llamada = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
    guion_llamada, '{{1}}', '{{cliente}}'), '{{2}}', '{{cuenta}}'),
    '{{3}}', '{{saldo_vencido}}'), '{{4}}', '{{dias_mora}}'), '{{5}}', '{{asesor}}')
WHERE id BETWEEN 2 AND 16 AND inicio > 0
  AND guion_llamada LIKE '%saldo vencido%{{3}}%{{4}}%días de mora%';

COMMIT;

-- Cualquier plantilla numerada que quede requiere revisar el significado de sus números.
SELECT id, nombre,
       COALESCE(mensaje_whatsapp REGEXP '[{][{][[:space:]]*[0-9]+[[:space:]]*[}][}]', 0) AS whatsapp_pendiente,
       COALESCE(guion_llamada REGEXP '[{][{][[:space:]]*[0-9]+[[:space:]]*[}][}]', 0) AS llamada_pendiente
FROM cob_segmentos
WHERE mensaje_whatsapp REGEXP '[{][{][[:space:]]*[0-9]+[[:space:]]*[}][}]'
   OR guion_llamada REGEXP '[{][{][[:space:]]*[0-9]+[[:space:]]*[}][}]'
ORDER BY id;
