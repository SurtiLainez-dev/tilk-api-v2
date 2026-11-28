-- Aplicar una sola vez después de crear-caja-chica-tk2.sql.
ALTER TABLE tk2_ct_movimientos_caja_chica
    ADD COLUMN fecha_cierre_programada DATE NULL,
    ADD COLUMN fondo_anterior JSON NULL;
