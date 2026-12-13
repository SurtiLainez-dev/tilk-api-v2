import db from '../../database/data-source.js';
import { readFileSync } from 'node:fs';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';

async function ejecutar() {
  await db.initialize();
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    const sql = (q: string) => runner.query(q);
    await sql("SET SESSION time_zone='-06:00'");
    if (process.argv[2] === 'instalar') {
      const [control] = await sql(
        `SELECT CURDATE()+0 dia,COUNT(*) cajas FROM cajas WHERE (id=46 AND codigo='SL-ONL') OR (id=47 AND codigo='SL-CTBLD')`,
      );
      if (
        Number(control.cajas) !== 2 ||
        String(control.dia) !== fechaHonduras().fecha.replaceAll('-', '')
      )
        throw Error('Verificar fecha y códigos de cajas');
      const triggers = await sql(
        "SELECT TRIGGER_NAME FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table IN ('historial_cajas','cierre_cajas','cajas') AND event_manipulation IN ('INSERT','UPDATE')",
      );
      if (triggers.length)
        throw Error('Revisar triggers ' + JSON.stringify(triggers));
      const script = readFileSync(
        new URL('./cierres-automaticos.sql', import.meta.url),
        'utf8',
      );
      for (const sentencia of script.replace(/^--.*$/gm, '').split(';')) {
        if (sentencia.trim()) await sql(sentencia);
      }
    }
    console.table(
      await sql(
        'SELECT id,codigo,activa,hora_cierre_automatico FROM cajas WHERE cierre_automatico=1',
      ),
    );
    console.table(
      await sql(`SELECT q.caja_id,q.estado,COUNT(*) tareas,MIN(DATE_FORMAT(q.fecha,'%Y-%m-%d')) desde,MAX(DATE_FORMAT(q.fecha,'%Y-%m-%d')) hasta,
 SUM(q.pdf IS NOT NULL) pdf,SUM(q.alerta IS NOT NULL) alertas,
 COUNT(cc.id) cierres,
 SUM((SELECT COUNT(*) FROM historial_cajas h WHERE h.cajas_id=q.caja_id AND h.fecha=q.fecha AND h.tipo_documento=7)) historial,
 SUM((SELECT COUNT(*) FROM cierre_cajas x WHERE x.cajas_id=q.caja_id AND x.fecha=q.fecha)>1) duplicados
 FROM caja_cierre_cola q LEFT JOIN cierre_cajas cc ON cc.id=q.cierre_id AND cc.cajas_id=q.caja_id AND cc.fecha=q.fecha AND cc.tipo_cierre='AUTOMATICO'
 GROUP BY q.caja_id,q.estado`),
    );
    console.table(
      await sql(
        'SELECT caja_id,estado,error,alerta,COUNT(*) n FROM caja_cierre_cola WHERE error IS NOT NULL OR alerta IS NOT NULL GROUP BY caja_id,estado,error,alerta LIMIT 10',
      ),
    );
  } catch (e) {
    await runner.query('ROLLBACK');
    throw e;
  } finally {
    await runner.release();
    await db.destroy();
  }
}
ejecutar().catch((e) => {
  console.error(e.code || e.message);
  process.exitCode = 1;
});
