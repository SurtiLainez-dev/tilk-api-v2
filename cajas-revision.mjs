// Desde la raíz de producción: docker exec -i tilk-api-v2 node --input-type=module < cajas-revision.mjs
import db from './dist/database/data-source.js';
import { CajaCierresConsultaService } from './dist/modules/caja/caja-cierres-consulta.service.js';
import { fechaHonduras } from './dist/common/helpers/fecha.helper.js';
await db.initialize();
try {
 const {fecha}=fechaHonduras();
 const consulta=new CajaCierresConsultaService();
 const cajas=await db.query('SELECT id,codigo,activa,estado_cierre FROM cajas WHERE id IN (46,47)');
 console.log('Fecha HN',fecha,cajas);
 for(const {id} of cajas){
 const registros=await db.query(`SELECT DATE_FORMAT(fecha,'%Y-%m-%d') dia, COUNT(*) n FROM cierre_cajas WHERE cajas_id=? AND fecha>=DATE_SUB(?,INTERVAL 120 DAY) AND fecha<? GROUP BY fecha`,[id,fecha,fecha]);
 const resumen={id,existentes:registros.length,duplicados:registros.filter(r=>Number(r.n)>1).length,pendientes:0,conEfectivo:0,sinMovimientos:0,errores:{}};
 const dias=await db.query(`SELECT DATE_FORMAT(fecha,'%Y-%m-%d') dia,SUM(tipo_documento=7) cierres FROM historial_cajas WHERE cajas_id=? AND fecha>=DATE_SUB(?,INTERVAL 120 DAY) AND fecha<? GROUP BY fecha`,[id,fecha,fecha]);
 for(let i=120;i>0;i--){
 const dia=new Date(Date.parse(fecha)-i*86400000).toISOString().slice(0,10);
 if(registros.some(r=>r.dia===dia))continue;
 resumen.pendientes++;
 const mov=dias.find(m=>m.dia===dia);
 if(!mov){resumen.sinMovimientos++;continue;}
 try{
 if(Number(mov.cierres)>0)throw Error('Historial de cierre sin cabecera');
 const totales=await consulta.calcular(db.manager,String(id),dia);
 if(totales.efectivo!==0)resumen.conEfectivo++;
 }catch(e){if(!e.getStatus && !e.message.startsWith('Historial'))throw e; resumen.errores[e.message]=(resumen.errores[e.message]||0)+1;}
 }
 console.log(resumen)
 }
 console.log(await db.query("SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.columns WHERE table_schema=DATABASE() AND TABLE_NAME IN ('cajas','cierre_cajas') AND COLUMN_NAME IN ('es_virtual','cierre_automatico','tipo_cierre','hora_cierre_automatico')"));
}finally{await db.destroy()}
