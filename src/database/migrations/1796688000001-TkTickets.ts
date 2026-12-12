import type { MigrationInterface, QueryRunner } from 'typeorm';

export class TkTickets1796688000001 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_agentes_tickets (
            user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
            auditor_id BIGINT UNSIGNED NOT NULL,
            activo TINYINT NOT NULL DEFAULT 1,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_ticket_ingresos (
            task_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
            ruta_origen VARCHAR(500) NULL,
            captura MEDIUMBLOB NULL,
            CONSTRAINT fk_tk_ticket_ingreso_task FOREIGN KEY (task_id) REFERENCES t_k_tasks(id) ON DELETE CASCADE
        ) ENGINE=InnoDB`);
        for (const [tabla, codigo, nombre] of [
            ['types', 'TKT', 'Ticket de soporte'],
            ['categories', 'SCLA', 'Por clasificar'],
            ['priorities', 'TK_SIN_CLASIFICAR', 'Por clasificar'],
        ]) {
            await db.query(`INSERT INTO t_k_task_${tabla} (cod,nombre,activo,created_at,updated_at)
                SELECT ?,?,1,NOW(),NOW() WHERE NOT EXISTS (SELECT 1 FROM t_k_task_${tabla} WHERE cod=?)`,
                [codigo, nombre, codigo]);
        }
    }

    async down(db: QueryRunner): Promise<void> {
        await db.query('DROP TABLE IF EXISTS t_k_ticket_ingresos');
        await db.query('DROP TABLE IF EXISTS t_k_agentes_tickets');
    }
}
