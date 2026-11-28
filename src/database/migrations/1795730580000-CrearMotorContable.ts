import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CrearMotorContable1795730580000 implements MigrationInterface {
    name = 'CrearMotorContable1795730580000';
    transaction = false;
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE tk2_ct_cuentas (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            slug CHAR(36) NOT NULL,
            empresa_id BIGINT UNSIGNED NOT NULL,
            padre_id BIGINT UNSIGNED NULL,
            codigo VARCHAR(40) NOT NULL,
            nombre VARCHAR(160) NOT NULL,
            descripcion TEXT NULL,
            clase ENUM('ACTIVO','PASIVO','PATRIMONIO','INGRESO','COSTO','GASTO') NOT NULL,
            naturaleza ENUM('DEUDORA','ACREEDORA') NOT NULL,
            nivel SMALLINT UNSIGNED NOT NULL DEFAULT 1,
            permite_movimiento TINYINT(1) NOT NULL DEFAULT 0,
            activa TINYINT(1) NOT NULL DEFAULT 1,
            created_by BIGINT UNSIGNED NOT NULL,
            updated_by BIGINT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE (slug),
            UNIQUE (empresa_id,codigo),
            UNIQUE (empresa_id,id),
            FOREIGN KEY (empresa_id,padre_id) REFERENCES tk2_ct_cuentas(empresa_id,id),
            FOREIGN KEY (updated_by) REFERENCES users(id),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
            FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE tk2_ct_periodos (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            slug CHAR(36) NOT NULL,
            empresa_id BIGINT UNSIGNED NOT NULL,
            ejercicio SMALLINT UNSIGNED NOT NULL,
            mes TINYINT UNSIGNED NOT NULL,
            nombre VARCHAR(100) NOT NULL,
            fecha_inicio DATE NOT NULL,
            fecha_fin DATE NOT NULL,
            estado ENUM('ABIERTO','CERRADO','BLOQUEADO') NOT NULL DEFAULT 'ABIERTO',
            created_by BIGINT UNSIGNED NOT NULL,
            cerrado_by BIGINT UNSIGNED NULL,
            cerrado_at DATETIME NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE (slug),
            UNIQUE (empresa_id,ejercicio,mes),
            UNIQUE (empresa_id,id),
            FOREIGN KEY (cerrado_by) REFERENCES users(id),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
            FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE tk2_ct_secuencias (
            empresa_id BIGINT UNSIGNED NOT NULL,
            ejercicio SMALLINT UNSIGNED NOT NULL,
            ultimo_numero BIGINT UNSIGNED NOT NULL DEFAULT 0,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (empresa_id,ejercicio),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE tk2_ct_partidas (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            slug CHAR(36) NOT NULL,
            empresa_id BIGINT UNSIGNED NOT NULL,
            periodo_id BIGINT UNSIGNED NOT NULL,
            sucursal_id BIGINT UNSIGNED NULL,
            correlativo VARCHAR(40) NOT NULL,
            fecha DATE NOT NULL,
            concepto VARCHAR(500) NOT NULL,
            modulo VARCHAR(60) NOT NULL,
            tipo_operacion VARCHAR(80) NOT NULL,
            referencia VARCHAR(150) NOT NULL,
            clave_operacion VARCHAR(191) NOT NULL,
            hash_operacion CHAR(64) NOT NULL,
            total_debe DECIMAL(20,2) NOT NULL,
            total_haber DECIMAL(20,2) NOT NULL,
            estado ENUM('CONTABILIZADA','REVERTIDA') NOT NULL DEFAULT 'CONTABILIZADA',
            partida_original_id BIGINT UNSIGNED NULL,
            created_by BIGINT UNSIGNED NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (slug),
            UNIQUE (empresa_id,correlativo),
            UNIQUE (empresa_id,clave_operacion),
            UNIQUE (partida_original_id),
            UNIQUE (empresa_id,id),
            KEY idx_ct_fecha (empresa_id,fecha),
            KEY idx_ct_origen (empresa_id,modulo,tipo_operacion,referencia),
            KEY idx_ct_sucursal (sucursal_id,fecha),
            FOREIGN KEY (empresa_id,periodo_id) REFERENCES tk2_ct_periodos(empresa_id,id),
            FOREIGN KEY (empresa_id,partida_original_id) REFERENCES tk2_ct_partidas(empresa_id,id),
            FOREIGN KEY (sucursal_id) REFERENCES sucursals(id),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
            FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE tk2_ct_movimientos (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            empresa_id BIGINT UNSIGNED NOT NULL,
            partida_id BIGINT UNSIGNED NOT NULL,
            cuenta_id BIGINT UNSIGNED NOT NULL,
            sucursal_id BIGINT UNSIGNED NULL,
            linea SMALLINT UNSIGNED NOT NULL,
            descripcion VARCHAR(500) NULL,
            debe DECIMAL(20,2) NOT NULL DEFAULT 0.00,
            haber DECIMAL(20,2) NOT NULL DEFAULT 0.00,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (partida_id,linea),
            FOREIGN KEY (empresa_id,partida_id) REFERENCES tk2_ct_partidas(empresa_id,id),
            FOREIGN KEY (empresa_id,cuenta_id) REFERENCES tk2_ct_cuentas(empresa_id,id),
            FOREIGN KEY (sucursal_id) REFERENCES sucursals(id),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE tk2_ct_configuraciones (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            slug CHAR(36) NOT NULL,
            empresa_id BIGINT UNSIGNED NOT NULL,
            clave VARCHAR(150) NOT NULL,
            nombre VARCHAR(150) NOT NULL,
            descripcion VARCHAR(500) NULL,
            cuenta_id BIGINT UNSIGNED NOT NULL,
            activa TINYINT(1) NOT NULL DEFAULT 1,
            created_by BIGINT UNSIGNED NOT NULL,
            updated_by BIGINT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE (slug),
            UNIQUE (empresa_id,clave),
            FOREIGN KEY (empresa_id,cuenta_id) REFERENCES tk2_ct_cuentas(empresa_id,id),
            FOREIGN KEY (updated_by) REFERENCES users(id),
            FOREIGN KEY (empresa_id) REFERENCES datos_empresas(id),
            FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    }
    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE tk2_ct_configuraciones`);
        await queryRunner.query(`DROP TABLE tk2_ct_movimientos`);
        await queryRunner.query(`DROP TABLE tk2_ct_partidas`);
        await queryRunner.query(`DROP TABLE tk2_ct_secuencias`);
        await queryRunner.query(`DROP TABLE tk2_ct_periodos`);
        await queryRunner.query(`DROP TABLE tk2_ct_cuentas`);
    }
}
