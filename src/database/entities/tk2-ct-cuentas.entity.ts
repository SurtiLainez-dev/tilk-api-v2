import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_cuentas' })
export class Tk2CtCuentas {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;
    @Column({ type: 'char', length: 36 })
    slug!: string;
    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    padre_id!: string | null;
    @Column({ type: 'varchar', length: 40 })
    codigo!: string;
    @Column({ type: 'varchar', length: 160 })
    nombre!: string;
    @Column({ type: 'text', nullable: true })
    descripcion!: string | null;
    @Column({ type: 'enum', enum: ['ACTIVO','PASIVO','PATRIMONIO','INGRESO','COSTO','GASTO'] })
    clase!: string;
    @Column({ type: 'enum', enum: ['DEUDORA','ACREEDORA'] })
    naturaleza!: string;
    @Column({ type: 'smallint', unsigned: true, default: 1 })
    nivel!: number;
    @Column({ type: 'tinyint', default: 0 })
    permite_movimiento!: number;
    @Column({ type: 'tinyint', default: 1 })
    activa!: number;
    @Column({ type: 'enum', enum: ['AGRUPADORA', 'RETIRADA'], nullable: true })
    rol_catalogo_gastos!: 'AGRUPADORA' | 'RETIRADA' | null;
    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    updated_by!: string | null;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
