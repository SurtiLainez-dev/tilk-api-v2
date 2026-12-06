import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MotivoRechazoDeposito1796515200001 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        if (!await queryRunner.hasColumn('depositos_clientes', 'motivo_rechazo')) {
            await queryRunner.query('ALTER TABLE depositos_clientes ADD COLUMN motivo_rechazo VARCHAR(255) NULL');
        }
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE depositos_clientes DROP COLUMN motivo_rechazo');
    }
}
