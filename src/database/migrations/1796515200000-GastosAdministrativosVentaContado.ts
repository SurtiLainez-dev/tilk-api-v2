import type { MigrationInterface, QueryRunner } from 'typeorm';

export class GastosAdministrativosVentaContado1796515200000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        if (!await queryRunner.hasColumn('tk2_precios', 'gastos_administrativos_venta_contado')) {
            await queryRunner.query(`
                ALTER TABLE tk2_precios
                ADD COLUMN gastos_administrativos_venta_contado DECIMAL(12,2) NULL
            `);
        }
        if (!await queryRunner.hasColumn('pagos_extras_ventas', 'total_inicial')) {
            await queryRunner.query(`
                ALTER TABLE pagos_extras_ventas ADD COLUMN total_inicial DECIMAL(9,2) NULL
            `);
        }
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE pagos_extras_ventas DROP COLUMN total_inicial');
        await queryRunner.query('ALTER TABLE tk2_precios DROP COLUMN gastos_administrativos_venta_contado');
    }
}
