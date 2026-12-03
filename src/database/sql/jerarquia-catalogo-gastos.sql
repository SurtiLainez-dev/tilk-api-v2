-- Aplicar antes de desplegar el backend que usa la nueva jerarquía.
ALTER TABLE tk2_ct_cuentas
    ADD COLUMN rol_catalogo_gastos ENUM('AGRUPADORA', 'RETIRADA') NULL;
