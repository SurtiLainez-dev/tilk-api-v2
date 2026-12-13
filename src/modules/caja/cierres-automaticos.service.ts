import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  fechaHonduras,
  ZONA_HORARIA_HONDURAS,
} from '../../common/helpers/fecha.helper.js';
import { CajaCierresService } from './caja-cierres.service.js';
import { CajaCierresPdfService } from '../documentos/caja/caja-cierres-pdf.service.js';
import { SpacesService } from '../spaces/spaces.service.js';

export function fechasVencidas(ahora: Date, hora: string) {
  const local = fechaHonduras(ahora);
  const ultimo = Date.parse(local.fecha) - (local.hora < hora ? 86400000 : 0);
  return Array.from({ length: 5 }, (_, i) =>
    new Date(ultimo - i * 86400000).toISOString().slice(0, 10),
  );
}
type Trabajo = {
  caja_id: string;
  dia: string;
  intentos: number;
  cierre_id: string | null;
};
const habilitada =
  "c.es_virtual=1 AND c.cierre_automatico=1 AND ((c.id=46 AND c.codigo='SL-ONL') OR (c.id=47 AND c.codigo='SL-CTBLD'))";
@Injectable()
export class CierresAutomaticosService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(CierresAutomaticosService.name);
  private readonly tareas: CronJob[] = [];
  private ocupado = false;
  private preparando = false;
  constructor(
    private db: DataSource,
    private cierres: CajaCierresService,
    private pdf: CajaCierresPdfService,
    private spaces: SpacesService,
  ) {}
  onApplicationBootstrap() {
    if (process.env.CIERRES_VIRTUALES !== 'true') return;
    const programar = (cronTime: string, onTick: () => Promise<void>) =>
      this.tareas.push(
        CronJob.from({
          cronTime,
          timeZone: ZONA_HORARIA_HONDURAS,
          onTick,
          start: true,
          waitForCompletion: true,
        }),
      );
    programar('0 55 23 * * *', () => this.programar());
    // Recuperación tras reinicios y verificación de movimientos posteriores al corte.
    programar('0 5 * * * *', () => this.programar());
    programar('*/5 * * * * *', () => this.procesar());
    this.logger.log(
      'Cajas virtuales 46/47: 23:55 America/Tegucigalpa, ventana de 5 fechas',
    );
    void this.programar();
  }
  onModuleDestroy() {
    for (const tarea of this.tareas) void tarea.stop();
  }
  async programar(ahora = new Date()) {
    if (this.preparando) return;
    this.preparando = true;
    try {
      const cajas = await this.db.query(
        `SELECT c.id,c.hora_cierre_automatico hora FROM cajas c WHERE ${habilitada} AND c.hora_cierre_automatico IS NOT NULL`,
      );
      for (const c of cajas) {
        const dias = fechasVencidas(ahora, c.hora);
        for (const dia of dias) {
          await this.db.query(
            `INSERT INTO caja_cierre_cola(caja_id,fecha)
 SELECT ?,? FROM DUAL WHERE NOT EXISTS(SELECT 1 FROM cierre_cajas WHERE cajas_id=? AND fecha=?)
 ON DUPLICATE KEY UPDATE caja_id=caja_id`,
            [c.id, dia, c.id, dia],
          );
        }
        const cambios = await this.db.query(
          `UPDATE caja_cierre_cola q SET alerta='Movimiento posterior al cierre. Revisar sin duplicar el cierre.'
 WHERE q.caja_id=? AND q.fecha BETWEEN ? AND ? AND q.alerta IS NULL AND q.cierre_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM historial_cajas h JOIN historial_cajas marca ON marca.cajas_id=h.cajas_id AND marca.fecha=h.fecha AND marca.tipo_documento=7
 WHERE h.cajas_id=q.caja_id AND h.fecha=q.fecha AND h.tipo_documento NOT IN (7,8) AND h.id>marca.id)`,
          [c.id, dias[4], dias[0]],
        );
        if (cambios.affectedRows)
          this.logger.warn('Movimientos posteriores al cierre en caja ' + c.id);
      }
      await this.procesar();
    } catch (e) {
      this.logger.error('No se pudo programar la cola: ' + this.mensaje(e));
    } finally {
      this.preparando = false;
    }
  }
  private mensaje(e: unknown) {
    const err = e as { code?: string; message?: string };
    return String(err?.code || err?.message || 'Error de cierre').slice(0, 500);
  }
  async procesar() {
    if (this.ocupado) return;
    this.ocupado = true;
    try {
      // Cada lote limita la presión sobre MySQL. Los PDF se procesan fuera del bloqueo de caja.
      for (let i = 0; i < 20; i++) {
        const trabajo = await this.reservar();
        if (!trabajo) break;
        try {
          if (trabajo.cierre_id) {
            await this.documentar(trabajo);
            if (i >= 4) break;
            continue;
          }
          await this.cerrar(trabajo);
        } catch (e) {
          const error = this.mensaje(e);
          const demora = Math.min(3600, 30 * 2 ** (trabajo.intentos - 1));
          await this.db.query(
            `UPDATE caja_cierre_cola SET estado=?,error=?,proximo=DATE_ADD(NOW(),INTERVAL ? SECOND)
 WHERE caja_id=? AND fecha=? AND intentos=? AND estado='procesando'`,
            [
              trabajo.intentos >= 5
                ? 'revision'
                : trabajo.cierre_id
                  ? 'pdf'
                  : 'pendiente',
              error,
              demora,
              trabajo.caja_id,
              trabajo.dia,
              trabajo.intentos,
            ],
          );
          this.logger.error(
            'Caja ' +
              trabajo.caja_id +
              ' ' +
              trabajo.dia +
              ' intento ' +
              trabajo.intentos +
              ': ' +
              error,
          );
        }
      }
    } catch (e) {
      this.logger.error('Error de cola: ' + this.mensaje(e));
    } finally {
      this.ocupado = false;
    }
  }
  private async reservar(): Promise<Trabajo | undefined> {
    return this.db.transaction('READ COMMITTED', async (m) => {
      const [t] =
        await m.query(`SELECT q.caja_id,DATE_FORMAT(q.fecha,'%Y-%m-%d') dia,q.intentos,q.cierre_id
 FROM caja_cierre_cola q JOIN cajas c ON c.id=q.caja_id WHERE ${habilitada}
 AND q.estado IN ('pendiente','procesando','pdf') AND q.proximo<=NOW()
 AND TIMESTAMP(q.fecha,c.hora_cierre_automatico)<=NOW()
 ORDER BY q.cierre_id IS NOT NULL,q.fecha,q.caja_id LIMIT 1 FOR UPDATE`);
      if (!t) return;
      await m.query(
        "UPDATE caja_cierre_cola SET estado='procesando',intentos=intentos+1,proximo=DATE_ADD(NOW(),INTERVAL 10 MINUTE) WHERE caja_id=? AND fecha=?",
        [t.caja_id, t.dia],
      );
      return { ...t, intentos: Number(t.intentos) + 1 };
    });
  }
  private async cerrar(t: Trabajo) {
    await this.db.transaction('READ COMMITTED', async (m) => {
      const [vigente] = await m.query(
        "SELECT caja_id FROM caja_cierre_cola WHERE caja_id=? AND fecha=? AND intentos=? AND estado='procesando' FOR UPDATE",
        [t.caja_id, t.dia, t.intentos],
      );
      if (!vigente) return;
      const id = await this.cierres.registrarAutomatico(
        m,
        String(t.caja_id),
        t.dia,
      );
      await m.query(
        'UPDATE caja_cierre_cola SET cierre_id=?,estado=?,intentos=0,error=NULL,proximo=NOW() WHERE caja_id=? AND fecha=?',
        [id, id ? 'pdf' : 'existente', t.caja_id, t.dia],
      );
    });
  }
  private async documentar(t: Trabajo) {
    const archivo = await this.pdf.generar(String(t.caja_id), t.dia);
    const key =
      'Contabilidad/caja/cierre/automatico/' +
      t.caja_id +
      '/' +
      t.dia +
      '-' +
      t.cierre_id +
      '.pdf';
    await this.spaces
      .getCliente()
      .send(
        new PutObjectCommand({
          Bucket: this.spaces.getBucket(),
          Key: key,
          Body: archivo,
          ContentType: 'application/pdf',
          ACL: 'private',
        }),
      );
    // file en cierre_cajas está reservado para el documento firmado.
    await this.db.query(
      "UPDATE caja_cierre_cola SET estado='completo',pdf=?,error=NULL WHERE caja_id=? AND fecha=? AND intentos=? AND estado='procesando'",
      [key, t.caja_id, t.dia, t.intentos],
    );
  }
}
