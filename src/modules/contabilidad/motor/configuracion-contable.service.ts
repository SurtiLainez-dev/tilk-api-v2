import { Injectable, ConflictException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { CuentaContableConfigurada } from './types/motor-contable.types.js';
@Injectable()
export class ConfiguracionContableService {
    constructor(private readonly dataSource: DataSource) {}
    async obtenerCuenta(empresaId:string, clave:string, manager?:EntityManager):Promise<CuentaContableConfigurada> {
        const rows = await (manager ?? this.dataSource.manager).query(`SELECT CAST(c.id AS CHAR) id,c.slug,c.codigo,c.nombre FROM tk2_ct_configuraciones cf JOIN tk2_ct_cuentas c ON c.id=cf.cuenta_id AND c.empresa_id=cf.empresa_id WHERE cf.empresa_id=? AND cf.clave=? AND cf.activa=1 AND c.activa=1 AND c.permite_movimiento=1`,[empresaId,clave]);
        if(!rows.length) throw new ConflictException(`Configuración contable no disponible: ${clave}`);
        return rows[0];
    }
    async obtenerCuentaId(empresaId:string,clave:string,manager?:EntityManager):Promise<string> { return (await this.obtenerCuenta(empresaId,clave,manager)).id; }
    async obtenerCuentas(empresaId:string,claves:string[],manager?:EntityManager):Promise<Record<string,CuentaContableConfigurada>> {
        const result:Record<string,CuentaContableConfigurada> = Object.create(null);
        for(const clave of new Set(claves)) result[clave]=await this.obtenerCuenta(empresaId,clave,manager);
        return result;
    }
}
