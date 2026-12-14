import { MigrationInterface, QueryRunner } from 'typeorm';

export class ComentariosCierreCajaChica1796774400001 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`CREATE TABLE IF NOT EXISTS tk2_ct_comentarios_caja_chica (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    movimiento_id BIGINT UNSIGNED NOT NULL,
    usuario_id BIGINT UNSIGNED NOT NULL,
    comentario VARCHAR(2000) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_tk2_cc_comentario_mov (movimiento_id, id),
    CONSTRAINT fk_tk2_cc_comentario_mov FOREIGN KEY (movimiento_id)
        REFERENCES tk2_ct_movimientos_caja_chica (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    }

    async down(db: QueryRunner): Promise<void> {
        await db.dropTable('tk2_ct_comentarios_caja_chica');
    }
}
