import type { MigrationInterface, QueryRunner } from 'typeorm';

export class TkContenido1796688000002 implements MigrationInterface {
    async up(db: QueryRunner): Promise<void> {
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_task_recurrences (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_id BIGINT UNSIGNED NOT NULL,
    frecuencia ENUM('DIARIO','SEMANAL','MENSUAL') NULL,
    intervalo INT UNSIGNED NOT NULL DEFAULT 1,
    dias_semana VARCHAR(255) NULL,
    dia_mes TINYINT UNSIGNED NULL,
    hora_generacion TIME NULL,
    hora_vencimiento TIME NULL,
    fecha_inicio DATE NULL,
    fecha_fin DATE NULL,
    zona_horaria VARCHAR(255) DEFAULT 'America/Tegucigalpa',
    cerrar_automatica TINYINT NOT NULL DEFAULT 0,
    generar_nueva_instancia TINYINT NOT NULL DEFAULT 1,
    activo TINYINT NOT NULL DEFAULT 1,
    observacion TEXT NULL,
    created_at TIMESTAMP NULL,
    updated_at TIMESTAMP NULL,
    deleted_at TIMESTAMP NULL,
    INDEX idx_tk_recordatorios_activos (activo,fecha_inicio,hora_generacion),
    CONSTRAINT fk_tk_recurrencia_tarea FOREIGN KEY (task_id) REFERENCES t_k_tasks(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_task_recurrence_runs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    task_recurrence_id BIGINT UNSIGNED NOT NULL,
    task_id_generada BIGINT UNSIGNED NULL,
    fecha_programada DATETIME NULL,
    fecha_ejecutada DATETIME NULL,
    estado ENUM('PENDIENTE','EJECUTADA','ERROR') NOT NULL DEFAULT 'PENDIENTE',
    mensaje TEXT NULL,
    created_at TIMESTAMP NULL,
    updated_at TIMESTAMP NULL,
    UNIQUE KEY uq_tk_recurrencia_ejecucion (task_recurrence_id,fecha_programada),
    CONSTRAINT fk_tk_run_recurrencia FOREIGN KEY (task_recurrence_id) REFERENCES t_k_task_recurrences(id) ON DELETE CASCADE,
    CONSTRAINT fk_tk_run_tarea FOREIGN KEY (task_id_generada) REFERENCES t_k_tasks(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_contenido (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    tipo ENUM('FORO','MANUAL') NOT NULL,
    autor_id BIGINT UNSIGNED NOT NULL,
    titulo VARCHAR(160) NOT NULL,
    contenido TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_tk_contenido_tipo (tipo,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_foro_respuestas (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    contenido_id BIGINT UNSIGNED NOT NULL,
    autor_id BIGINT UNSIGNED NOT NULL,
    mensaje TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_tk_respuesta_contenido (contenido_id,id),
    CONSTRAINT fk_tk_respuesta_contenido FOREIGN KEY (contenido_id) REFERENCES t_k_contenido(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_contenido_accesos (
    contenido_id BIGINT UNSIGNED NOT NULL,
    tipo ENUM('USUARIO','GRUPO') NOT NULL,
    destino_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (contenido_id,tipo,destino_id),
    INDEX idx_tk_acceso_destino (tipo,destino_id,contenido_id),
    CONSTRAINT fk_tk_acceso_contenido FOREIGN KEY (contenido_id) REFERENCES t_k_contenido(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_contenido_paginas (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    contenido_id BIGINT UNSIGNED NOT NULL,
    orden INT UNSIGNED NOT NULL,
    titulo VARCHAR(160) NOT NULL,
    cuerpo MEDIUMTEXT NOT NULL,
    diapositiva TINYINT NOT NULL DEFAULT 1,
    UNIQUE KEY uq_tk_pagina_orden (contenido_id,orden),
    CONSTRAINT fk_tk_pagina_contenido FOREIGN KEY (contenido_id) REFERENCES t_k_contenido(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_contenido_archivos (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    autor_id BIGINT UNSIGNED NOT NULL,
    pagina_id BIGINT UNSIGNED NULL,
    respuesta_id BIGINT UNSIGNED NULL,
    clave CHAR(64) NOT NULL,
    nombre VARCHAR(180) NOT NULL,
    mime VARCHAR(100) NOT NULL,
    bytes INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_tk_archivo_clave (clave),
    INDEX idx_tk_archivo_autor (autor_id,created_at),
    CONSTRAINT fk_tk_archivo_pagina FOREIGN KEY (pagina_id) REFERENCES t_k_contenido_paginas(id),
    CONSTRAINT fk_tk_archivo_respuesta FOREIGN KEY (respuesta_id) REFERENCES t_k_foro_respuestas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        await db.query(`CREATE TABLE IF NOT EXISTS t_k_contenido_menciones (
    respuesta_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (respuesta_id,user_id),
    CONSTRAINT fk_tk_mencion_respuesta FOREIGN KEY (respuesta_id) REFERENCES t_k_foro_respuestas(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    }

    async down(): Promise<void> {
        throw new Error('Esta migración conserva el contenido y el historial de TK.');
    }
}