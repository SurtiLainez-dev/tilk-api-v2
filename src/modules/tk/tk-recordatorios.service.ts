import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';

@Injectable()
export class TkRecordatoriosService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(TkRecordatoriosService.name);
    private timer?: NodeJS.Timeout;
    private ejecutando = false;

    constructor(private readonly db: DataSource) {}

    onModuleInit() {
        if (process.env.TK_RECORDATORIOS_ACTIVOS === 'true') {
            this.timer = setInterval(() => void this.procesar(), 30_000);
            this.timer.unref();
        }
    }

    onModuleDestroy() {
        clearInterval(this.timer);
    }

    async crear(usuario: number, body: Record<string, unknown>) {
        const titulo = typeof body?.titulo === 'string' ? body.titulo.trim() : '';
        const detalle = typeof body?.detalle === 'string' ? body.detalle.trim() : null;
        const inicio = this.fecha(body?.fecha_inicio);
        const recurrente = body?.es_recurrente === true;
        const fin = recurrente ? this.fecha(body?.fecha_fin, true) : inicio;
        const hora = body?.hora_generacion;
        const horaVencimiento = body?.hora_vencimiento || null;
        const frecuencia = recurrente ? (body?.frecuencia === 'PERSONALIZADO' ? 'SEMANAL' : body?.frecuencia) : 'DIARIO';
        const intervalo = recurrente ? Number(body?.intervalo ?? 1) : 1;
        const dias = Array.isArray(body?.dias_semana) ? [...new Set(body.dias_semana.map(Number))] : [];
        const diaMes = Number(body?.dia_mes);
        if (!titulo || titulo.length > 255 || (detalle?.length ?? 0) > 8000 || (fin && fin < inicio!)
            || typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)
            || (horaVencimiento !== null && (typeof horaVencimiento !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(horaVencimiento)))
            || !['DIARIO','SEMANAL','MENSUAL'].includes(String(frecuencia))
            || !Number.isInteger(intervalo) || intervalo < 1 || intervalo > 365
            || (frecuencia === 'SEMANAL' && (!dias.length || dias.some(d => !Number.isInteger(d) || d < 1 || d > 7)))
            || (frecuencia === 'MENSUAL' && (!Number.isInteger(diaMes) || diaMes < 1 || diaMes > 31))) {
            throw new BadRequestException('Revisa el título, las fechas, la hora y la frecuencia del recordatorio.');
        }

        return this.db.transaction(async db => {
            const uuid = randomUUID();
            const result = await db.query(`INSERT INTO t_k_tasks (uuid,cod,titulo,detalle,fecha_programada,
                created_by_user_id,assigned_to_user_id,t_k_task_type_id,t_k_task_category_id,t_k_task_status_id,
                t_k_task_priority_id,es_recordatorio,es_recurrente,es_plantilla,created_at,updated_at)
                SELECT ?,?,?,?,?,?,?,ty.id,ca.id,st.id,pr.id,1,?,?,NOW(),NOW()
                FROM t_k_task_types ty,t_k_task_categories ca,t_k_task_statuses st,t_k_task_priorities pr
                WHERE ty.id=3 AND ca.id=5 AND st.cod='RECIBIDO' AND pr.id=1 ORDER BY st.id LIMIT 1`,
                [uuid,`REC-${uuid}`,titulo,detalle,inicio,usuario,usuario,recurrente,recurrente]);
            if (result.affectedRows !== 1) throw new BadRequestException('Falta el catálogo de recordatorios de TK.');
            const [{ id }] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
            await db.query(`INSERT INTO t_k_task_recurrences (task_id,frecuencia,intervalo,dias_semana,dia_mes,
                hora_generacion,hora_vencimiento,fecha_inicio,fecha_fin,zona_horaria,cerrar_automatica,generar_nueva_instancia,activo,created_at,updated_at)
                VALUES (?,?,?,?,?,?,?,?,?,'America/Tegucigalpa',0,?,?,NOW(),NOW())`,
                [id,frecuencia,intervalo,frecuencia === 'SEMANAL' ? dias.join(',') : null,
                    frecuencia === 'MENSUAL' ? diaMes : null,hora,horaVencimiento,inicio,fin,recurrente && body.generar_nueva_instancia === true,body.activo !== false]);
            if (!recurrente || body.generar_nueva_instancia !== true) await this.asignar(db,id,usuario);
            return { task_id: id };
        });
    }

    async programarTarea(usuario: number, uuid: string, body: Record<string, unknown>) {
        const inicio = this.fecha(body?.fecha_inicio);
        const fin = this.fecha(body?.fecha_fin, true);
        const hora = body?.hora_generacion;
        const intervalo = Number(body?.intervalo);
        if ((fin && fin < inicio!) || typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)
            || !Number.isInteger(intervalo) || intervalo < 1 || intervalo > 365) {
            throw new BadRequestException('Revisa las fechas, la hora de Honduras y el intervalo.');
        }
        return this.db.transaction(async db => {
            const [tarea] = await db.query(`SELECT id FROM t_k_tasks
                WHERE uuid=? AND created_by_user_id=? AND assigned_to_user_id IS NOT NULL
                AND es_recordatorio=0 AND es_ticket=0 AND es_instancia_recurrente=0
                AND relacion_id IS NULL AND deleted_at IS NULL FOR UPDATE`, [uuid,usuario]);
            if (!tarea) throw new BadRequestException('La tarea debe ser propia, tener responsable y admitir recurrencia.');
            const [programa] = await db.query(`SELECT id FROM t_k_task_recurrences
                WHERE task_id=? AND observacion='TK NestJS' AND deleted_at IS NULL FOR UPDATE`, [tarea.id]);
            if (programa) {
                await db.query(`UPDATE t_k_task_recurrences SET intervalo=?,fecha_inicio=?,fecha_fin=?,
                    hora_generacion=?,activo=1,updated_at=NOW() WHERE id=?`, [intervalo,inicio,fin,hora,programa.id]);
            } else {
                await db.query(`INSERT INTO t_k_task_recurrences (task_id,frecuencia,intervalo,fecha_inicio,
                    fecha_fin,hora_generacion,zona_horaria,generar_nueva_instancia,activo,observacion,created_at,updated_at)
                    VALUES (?,'DIARIO',?,?,?,?,'America/Tegucigalpa',1,1,'TK NestJS',NOW(),NOW())`, [tarea.id,intervalo,inicio,fin,hora]);
            }
            await db.query('UPDATE t_k_tasks SET es_recurrente=1,updated_at=NOW() WHERE id=?', [tarea.id]);
            return { task_id: tarea.id };
        });
    }

    async procesar(ahora = new Date()) {
        if (this.ejecutando) return;
        this.ejecutando = true;
        try {
            const { fecha, hora } = fechaHonduras(ahora);
            const recordatorios = await this.db.query(`SELECT CAST(r.id AS CHAR) id FROM t_k_task_recurrences r
                JOIN t_k_tasks t ON t.id=r.task_id
                WHERE ((t.es_recordatorio=1 AND t.cod LIKE 'REC-%') OR r.observacion='TK NestJS')
                AND t.deleted_at IS NULL AND r.activo=1 AND r.deleted_at IS NULL
                AND r.fecha_inicio<=? AND (r.fecha_fin IS NULL OR r.fecha_fin>=?) AND r.hora_generacion<=?
                AND NOT EXISTS (SELECT 1 FROM t_k_task_recurrence_runs run WHERE run.task_recurrence_id=r.id
                    AND run.fecha_programada>=? AND run.fecha_programada<DATE_ADD(?,INTERVAL 1 DAY) AND run.estado='EJECUTADA')`,
                [fecha,fecha,hora,fecha,fecha]);
            for (const item of recordatorios) {
                try {
                    await this.db.transaction(async db => {
                        const [fila] = await db.query(`SELECT r.*,DATE_FORMAT(r.fecha_inicio,'%Y-%m-%d') inicio,
                            t.titulo,t.detalle,t.es_recurrente,t.es_recordatorio,t.assigned_to_user_id usuario
                            FROM t_k_task_recurrences r JOIN t_k_tasks t ON t.id=r.task_id
                            WHERE r.id=? AND r.activo=1 AND r.deleted_at IS NULL AND t.deleted_at IS NULL FOR UPDATE`, [item.id]);
                        if (!fila?.usuario || !this.corresponde(fila, fecha)) return;
                        const programada = `${fecha} ${fila.hora_generacion}`;
                        const [previo] = await db.query(`SELECT id FROM t_k_task_recurrence_runs
                            WHERE task_recurrence_id=? AND fecha_programada>=? AND fecha_programada<DATE_ADD(?,INTERVAL 1 DAY)
                            AND estado='EJECUTADA' FOR UPDATE`, [item.id,fecha,fecha]);
                        if (previo) return;
                        const tarea = fila.generar_nueva_instancia
                            ? (fila.es_recordatorio ? await this.instancia(db,fila.task_id,fecha,fila.usuario) : await this.copiarTarea(db,fila.task_id,fecha))
                            : fila.task_id;
                        await db.query(`INSERT INTO t_k_task_recurrence_runs
                            (task_recurrence_id,task_id_generada,fecha_programada,fecha_ejecutada,estado,created_at,updated_at)
                            VALUES (?,?,?,NOW(),'EJECUTADA',NOW(),NOW())`, [item.id,tarea,programada]);
                        await db.query(`INSERT INTO tilk_notificaciones
                            (uuid,nombre,detalle_breve,detalle_largo,user_crea_id,user_destino_id,ruta,parametro,abierta,created_at,updated_at)
                            VALUES (?,?,?,?,?,?,?,NULL,0,NOW(),NOW())`,
                            [randomUUID(),fila.es_recordatorio ? 'Recordatorio de TK' : 'Tarea recurrente de TK',fila.titulo,fila.detalle,fila.usuario,fila.usuario,"/apps/tk?tarea=" + tarea]);
                    });
                } catch (error) {
                    this.logger.error(`Error al ejecutar recordatorio ${item.id}`, error instanceof Error ? error.stack : undefined);
                }
            }
        } catch (error) {
            this.logger.error('No se pudieron consultar los recordatorios', error instanceof Error ? error.stack : undefined);
        } finally {
            this.ejecutando = false;
        }
    }

    private corresponde(fila: { inicio: string; es_recurrente: number; intervalo: number; frecuencia: string; dias_semana: string | null; dia_mes: number }, fecha: string) {
        if (!fila.es_recurrente) return fila.inicio === fecha;
        const actual = new Date(fecha + 'T00:00:00Z');
        const inicio = new Date(fila.inicio + 'T00:00:00Z');
        const dias = (actual.getTime() - inicio.getTime()) / 86_400_000;
        if (fila.frecuencia === 'DIARIO') return dias % fila.intervalo === 0;
        if (fila.frecuencia === 'SEMANAL') {
            const semana = Math.floor((dias + (inicio.getUTCDay() + 6) % 7) / 7);
            const seleccion = String(fila.dias_semana ?? '').match(/\d+/g)?.map(Number) ?? [];
            return semana % fila.intervalo === 0 && seleccion.includes(actual.getUTCDay() || 7);
        }
        const meses = (actual.getUTCFullYear() - inicio.getUTCFullYear()) * 12 + actual.getUTCMonth() - inicio.getUTCMonth();
        return fila.frecuencia === 'MENSUAL' && meses % fila.intervalo === 0 && actual.getUTCDate() === Number(fila.dia_mes);
    }

    private fecha(valor: unknown, opcional = false): string | null {
        if (!valor && opcional) return null;
        const dia = typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? new Date(valor + 'T00:00:00Z') : null;
        if (!dia || !Number.isFinite(+dia) || dia.toISOString().slice(0,10) !== valor) throw new BadRequestException('Fecha inválida.');
        return valor as string;
    }

    private asignar(db: EntityManager, tarea: string, usuario: number) {
        return db.query(`INSERT INTO t_k_task_users
            (task_id,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,created_at,updated_at)
            VALUES (?,?,'RESPONSABLE',1,1,0,0,NOW(),NOW())`, [tarea,usuario]);
    }

    private async copiarTarea(db: EntityManager, plantilla: string, fecha: string) {
        const uuid = randomUUID();
        const resultado = await db.query(`INSERT INTO t_k_tasks (uuid,cod,titulo,detalle,project_id,fecha_programada,
            fecha_inicio,fecha_limite,created_by_user_id,assigned_to_user_id,requested_by_user_id,auditor_id,
            t_k_task_type_id,t_k_task_category_id,t_k_task_status_id,t_k_task_priority_id,hora_estimada_min,
            es_checklist,es_privada,es_instancia_recurrente,template_task_id,created_at,updated_at)
            SELECT ?,?,t.titulo,t.detalle,t.project_id,?,?,DATE_ADD(?,INTERVAL COALESCE(DATEDIFF(t.fecha_limite,t.fecha_inicio),0) DAY),
                t.created_by_user_id,t.assigned_to_user_id,t.requested_by_user_id,t.auditor_id,
                t.t_k_task_type_id,t.t_k_task_category_id,st.id,t.t_k_task_priority_id,t.hora_estimada_min,
                t.es_checklist,t.es_privada,1,t.id,NOW(),NOW()
            FROM t_k_tasks t JOIN t_k_task_statuses st ON st.cod='RECIBIDO'
            WHERE t.id=? ORDER BY st.id LIMIT 1`, [uuid,'TKR-'+uuid,fecha,fecha,fecha,plantilla]);
        if (resultado.affectedRows !== 1) throw new Error('Falta el estado inicial de TK.');
        const [{ id }] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
        await db.query(`INSERT INTO t_k_task_users
            (task_id,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,notificar_email,notificar_push,created_at,updated_at)
            SELECT ?,user_id,rol,es_responsable,puede_comentar,puede_editar,puede_cerrar,notificar_email,notificar_push,NOW(),NOW()
            FROM t_k_task_users WHERE task_id=?`, [id,plantilla]);
        await db.query(`INSERT INTO t_k_task_tag_items (task_id,tag_id,created_at,updated_at)
            SELECT ?,tag_id,NOW(),NOW() FROM t_k_task_tag_items WHERE task_id=?`, [id,plantilla]);
        await db.query(`INSERT INTO t_k_task_check_lists (task_id,titulo,orden,completado,peso_porcentaje,activo,created_at,updated_at)
            SELECT ?,titulo,orden,0,peso_porcentaje,activo,NOW(),NOW() FROM t_k_task_check_lists WHERE task_id=?`, [id,plantilla]);
        await db.query(`INSERT INTO t_k_task_attachments (task_id,project_id,uploaded_by_user_id,nombre_original,
            nombre_guardado,ruta,extension,mime_type,peso_bytes,detalle,es_evidencia,created_at,updated_at)
            SELECT ?,project_id,uploaded_by_user_id,nombre_original,nombre_guardado,ruta,extension,mime_type,
                peso_bytes,detalle,0,NOW(),NOW() FROM t_k_task_attachments
            WHERE task_id=? AND comment_id IS NULL AND COALESCE(es_evidencia,0)=0 AND deleted_at IS NULL`, [id,plantilla]);
        return id;
    }

    private async instancia(db: EntityManager, plantilla: string, fecha: string, usuario: number) {
        const uuid = randomUUID();
        await db.query(`INSERT INTO t_k_tasks (uuid,cod,titulo,detalle,fecha_programada,fecha_limite,
            created_by_user_id,assigned_to_user_id,auditor_id,t_k_task_type_id,t_k_task_category_id,t_k_task_status_id,
            t_k_task_priority_id,es_recordatorio,es_instancia_recurrente,template_task_id,created_at,updated_at)
            SELECT ?,?,titulo,detalle,?,?,created_by_user_id,assigned_to_user_id,auditor_id,t_k_task_type_id,t_k_task_category_id,
                t_k_task_status_id,t_k_task_priority_id,1,1,id,NOW(),NOW() FROM t_k_tasks WHERE id=?`,
            [uuid,`REC-${uuid}`,fecha,fecha,plantilla]);
        const [{ id }] = await db.query('SELECT CAST(LAST_INSERT_ID() AS CHAR) id');
        await this.asignar(db,id,usuario);
        return id;
    }
}
