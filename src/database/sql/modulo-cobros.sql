ALTER TABLE cob_segmentos
    ADD COLUMN mensaje_whatsapp TEXT NULL,
    ADD COLUMN guion_llamada TEXT NULL;

ALTER TABLE cob_gestions
    ADD COLUMN operacion_uuid CHAR(36) NULL,
    ADD UNIQUE KEY uq_cob_gestion_operacion (operacion_uuid);

-- Registrar Cobros como pestaña interna del layout de Tilk.
INSERT INTO inicio_modulos
    (`key`, title, icon, description, color, params, disable, external_window, created_at, updated_at)
SELECT 'cobros', 'Cobros', 'mdi-account-cash-outline', 'Portafolios, segmentos y gestiones de cobro',
       'cyan', '/apps/portafolios', 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM inicio_modulos WHERE `key` = 'cobros');

-- Habilitar inicialmente a administradores y responsables activos.
INSERT INTO inicio_modulo_users (user_id, inicio_modulo_id, active, created_at, updated_at)
SELECT u.id, m.id, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM users u
JOIN inicio_modulos m ON m.`key` = 'cobros'
WHERE u.estado = 1
  AND (u.tipo_usuario_id = 1 OR EXISTS (SELECT 1 FROM cob_portafolios p WHERE p.user_id = u.id))
  AND NOT EXISTS (
      SELECT 1 FROM inicio_modulo_users permiso
      WHERE permiso.user_id = u.id AND permiso.inicio_modulo_id = m.id
  );
