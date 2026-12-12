import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AjustesCalendarioPagos1796688000003 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`CREATE TABLE IF NOT EXISTS facturacion_ajustes_pagos (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            venta_id BIGINT UNSIGNED NOT NULL,
            pago_id BIGINT UNSIGNED NOT NULL,
            pago_generado_id BIGINT UNSIGNED NULL,
            usuario_id BIGINT UNSIGNED NOT NULL,
            usuario VARCHAR(255) NOT NULL,
            accion ENUM('REPROGRAMAR','DIVIDIR') NOT NULL,
            motivo VARCHAR(500) NOT NULL,
            antes JSON NOT NULL,
            despues JSON NOT NULL,
            creado_at DATETIME NOT NULL,
            INDEX ix_facturacion_ajuste_venta (venta_id,id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    }

    async down(): Promise<void> {
        // El historial de operaciones se conserva al revertir el despliegue.
    }
}
