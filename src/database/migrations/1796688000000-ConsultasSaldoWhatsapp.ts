import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ConsultasSaldoWhatsapp1796688000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS consultas_saldo_whatsapp (
                remitente_hash CHAR(64) CHARACTER SET ascii PRIMARY KEY,
                conversacion_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
                ultimo_mensaje_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
                paso VARCHAR(16) NOT NULL DEFAULT 'INICIO',
                intentos TINYINT UNSIGNED NOT NULL DEFAULT 0,
                cliente_id BIGINT UNSIGNED NULL,
                actualizado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) ENGINE=InnoDB
        `);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('DROP TABLE consultas_saldo_whatsapp');
    }
}
