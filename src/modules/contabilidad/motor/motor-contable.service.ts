import { Injectable, BadRequestException, ConflictException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID, createHash } from 'node:crypto';
import type { RegistrarPartidaInput, RevertirPartidaInput, PartidaContableResultado, MovimientoContableNormalizado } from './types/motor-contable.types.js';
import { dineroACentavos, centavosADinero, normalizarDinero } from './utils/dinero.util.js';
@Injectable()
export class MotorContableService {
    constructor(private readonly dataSource: DataSource) {}
    private transaccion<T>(em:EntityManager|undefined, fn:(em:EntityManager)=>Promise<T>):Promise<T> {
        if(!em) return this.dataSource.transaction(fn);
        if(!em.queryRunner?.isTransactionActive || em.connection !== this.dataSource) throw new BadRequestException('Se requiere una transacción activa del mismo DataSource.');
        return fn(em);
    }
    private id(v:string):void { if(typeof v!=='string'|| !/^[1-9]\d{0,19}$/.test(v)||BigInt(v)>18446744073709551615n) throw new BadRequestException('ID inválido.'); }
    private fecha(v:string):void { if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<'1000-01-01') throw new BadRequestException('Fecha inválida.'); const d=new Date(v+'T00:00:00Z'); if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v) throw new BadRequestException('Fecha inválida.'); }
    private texto(v:string,max:number):void { if(typeof v!=='string'||!v.trim()||v.length>max) throw new BadRequestException('Texto contable inválido.'); }
    private async autorizar(empresa:string,usuario:string,em:EntityManager):Promise<void> {
        this.id(empresa); this.id(usuario);
        if(!(await em.query('SELECT id FROM datos_empresas WHERE id=? FOR UPDATE',[empresa])).length) throw new NotFoundException('Empresa inexistente.');
        if(!(await em.query('SELECT id FROM users WHERE id=? AND datos_empresa_id=? AND estado=1',[usuario,empresa])).length) throw new ForbiddenException('Usuario no autorizado.');
    }
    async registrarPartida(input:RegistrarPartidaInput,manager?:EntityManager):Promise<PartidaContableResultado> { return this.transaccion(manager,em=>this.registrar(input,em)); }
    private async registrar(i:RegistrarPartidaInput,em:EntityManager,original:string|null=null):Promise<PartidaContableResultado> {
        this.fecha(i.fecha); this.texto(i.concepto,500); this.texto(i.modulo,60); this.texto(i.tipoOperacion,80); this.texto(i.referencia,150); this.texto(i.claveOperacion,191);
        if(i.sucursalId!=null) this.id(i.sucursalId);
        if(!Array.isArray(i.movimientos)||i.movimientos.length<2||i.movimientos.length>1000) throw new BadRequestException('Se requieren entre 2 y 1000 movimientos.');
        const movs:MovimientoContableNormalizado[]=i.movimientos.map(m=>{
            this.id(m.cuentaId); const sucursalId=m.sucursalId===undefined?i.sucursalId??null:m.sucursalId; if(sucursalId!==null) this.id(sucursalId);
            const debe=normalizarDinero(m.debe??'0'),haber=normalizarDinero(m.haber??'0');
            if((debe==='0.00')===(haber==='0.00')) throw new BadRequestException('Cada línea requiere debe o haber exclusivamente.');
            if(m.descripcion!=null&&(typeof m.descripcion!=='string'||m.descripcion.length>500)) throw new BadRequestException('Descripción inválida.');
            return {cuentaId:m.cuentaId,sucursalId,descripcion:m.descripcion?.trim()||null,debe,haber};
        });
        const totalDebe=centavosADinero(movs.reduce((a,m)=>a+dineroACentavos(m.debe),0n)); const totalHaber=centavosADinero(movs.reduce((a,m)=>a+dineroACentavos(m.haber),0n));
        if(totalDebe!==totalHaber||totalDebe==='0.00') throw new BadRequestException('Partida descuadrada.');
        const hash=createHash('sha256').update(JSON.stringify([i.empresaId,i.sucursalId??null,i.fecha,i.concepto.trim(),i.modulo,i.tipoOperacion,i.referencia,i.claveOperacion,original,movs])).digest('hex');
        await this.autorizar(i.empresaId,i.usuarioId,em);
        const [prev]=await em.query(`SELECT slug,correlativo,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,CAST(total_debe AS CHAR) totalDebe,CAST(total_haber AS CHAR) totalHaber,estado,hash_operacion FROM tk2_ct_partidas WHERE empresa_id=? AND clave_operacion=? FOR UPDATE`,[i.empresaId,i.claveOperacion]);
        if(prev){ if(prev.hash_operacion!==hash) throw new ConflictException('Clave utilizada con datos diferentes.'); const {hash_operacion,...result}=prev; return {...result,existente:true}; }
        const periodos=await em.query('SELECT CAST(id AS CHAR) id,ejercicio,estado FROM tk2_ct_periodos WHERE empresa_id=? AND fecha_inicio<=? AND fecha_fin>=? FOR UPDATE',[i.empresaId,i.fecha,i.fecha]);
        if(periodos.length!==1||periodos[0].estado!=='ABIERTO') throw new ConflictException('Período no abierto o ambiguo.'); const periodo=periodos[0];
        const sucursales=[...new Set([i.sucursalId,...movs.map(m=>m.sucursalId)].filter((v):v is string=>v!=null))];
        if(sucursales.length&&(await em.query(`SELECT id FROM sucursals WHERE id IN (${sucursales.map(()=>'?').join(',')})`,sucursales)).length!==sucursales.length) throw new BadRequestException('Sucursal inexistente.');
        const ids=[...new Set(movs.map(m=>m.cuentaId))];
        const cuentas=await em.query(`SELECT id,activa,permite_movimiento FROM tk2_ct_cuentas WHERE empresa_id=? AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[i.empresaId,...ids]);
        if(cuentas.length!==ids.length||cuentas.some((c:any)=>!original&&(Number(c.activa)!==1||Number(c.permite_movimiento)!==1))) throw new ConflictException('Cuenta contable no disponible.');
        await em.query('INSERT INTO tk2_ct_secuencias (empresa_id,ejercicio,ultimo_numero) VALUES (?,?,0) ON DUPLICATE KEY UPDATE ultimo_numero=ultimo_numero',[i.empresaId,periodo.ejercicio]);
        const [seq]=await em.query('SELECT CAST(ultimo_numero AS CHAR) ultimo FROM tk2_ct_secuencias WHERE empresa_id=? AND ejercicio=? FOR UPDATE',[i.empresaId,periodo.ejercicio]);
        const siguiente=(BigInt(seq.ultimo)+1n).toString();
        await em.query('UPDATE tk2_ct_secuencias SET ultimo_numero=? WHERE empresa_id=? AND ejercicio=?',[siguiente,i.empresaId,periodo.ejercicio]);
        const slug=randomUUID(),correlativo=`PC-${periodo.ejercicio}-${siguiente.padStart(8,'0')}`;
        await em.query(`INSERT INTO tk2_ct_partidas (slug,empresa_id,periodo_id,sucursal_id,correlativo,fecha,concepto,modulo,tipo_operacion,referencia,clave_operacion,hash_operacion,total_debe,total_haber,partida_original_id,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[slug,i.empresaId,periodo.id,i.sucursalId??null,correlativo,i.fecha,i.concepto.trim(),i.modulo,i.tipoOperacion,i.referencia,i.claveOperacion,hash,totalDebe,totalHaber,original,i.usuarioId]);
        const [p]=await em.query('SELECT CAST(id AS CHAR) id FROM tk2_ct_partidas WHERE slug=?',[slug]);
        for(const [n,m] of movs.entries()) await em.query('INSERT INTO tk2_ct_movimientos (empresa_id,partida_id,cuenta_id,sucursal_id,linea,descripcion,debe,haber) VALUES (?,?,?,?,?,?,?,?)',[i.empresaId,p.id,m.cuentaId,m.sucursalId,n+1,m.descripcion,m.debe,m.haber]);
        return {slug,correlativo,fecha:i.fecha,totalDebe,totalHaber,estado:'CONTABILIZADA',existente:false};
    }
    async revertirPartida(i:RevertirPartidaInput,manager?:EntityManager):Promise<PartidaContableResultado> {
        return this.transaccion(manager,async em=>{
            this.fecha(i.fecha); this.texto(i.motivo,450); await this.autorizar(i.empresaId,i.usuarioId,em);
            const [p]=await em.query('SELECT CAST(id AS CHAR) id,CAST(sucursal_id AS CHAR) sucursalId,slug,correlativo,partida_original_id FROM tk2_ct_partidas WHERE empresa_id=? AND slug=? FOR UPDATE',[i.empresaId,i.partidaSlug]);
            if(!p) throw new NotFoundException('Partida inexistente.'); if(p.partida_original_id!==null) throw new ConflictException('No se revierte una reversión.');
            const movimientos=await em.query('SELECT CAST(cuenta_id AS CHAR) cuentaId,CAST(sucursal_id AS CHAR) sucursalId,descripcion,CAST(haber AS CHAR) debe,CAST(debe AS CHAR) haber FROM tk2_ct_movimientos WHERE empresa_id=? AND partida_id=? ORDER BY linea',[i.empresaId,p.id]);
            const r=await this.registrar({empresaId:i.empresaId,usuarioId:i.usuarioId,sucursalId:p.sucursalId,fecha:i.fecha,concepto:`Reversión ${p.correlativo}: ${i.motivo.trim()}`,modulo:'CONTABILIDAD',tipoOperacion:'REVERSION',referencia:p.slug,claveOperacion:`REVERSION:${p.slug}`,movimientos},em,p.id);
            await em.query("UPDATE tk2_ct_partidas SET estado='REVERTIDA' WHERE empresa_id=? AND id=?",[i.empresaId,p.id]); return r;
        });
    }
}
