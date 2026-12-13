import { MigrationInterface, QueryRunner } from 'typeorm';

export class TkVisibilidadManuales1796774400000 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        if (!await db.hasColumn('t_k_contenido', 'visibilidad')) {
            await db.query("ALTER TABLE t_k_contenido ADD COLUMN visibilidad ENUM('PRIVADO','PUBLICO') NOT NULL DEFAULT 'PRIVADO'");
        }
    }

    async down(db: QueryRunner): Promise<void> {
        await db.dropColumn('t_k_contenido', 'visibilidad');
    }
}
