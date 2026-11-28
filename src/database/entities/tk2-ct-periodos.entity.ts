import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_periodos' })
export class Tk2CtPeriodos {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;
    @Column({ type: 'char', length: 36 })
    slug!: string;
    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @Column({ type: 'smallint', unsigned: true })
    ejercicio!: number;
    @Column({ type: 'tinyint', unsigned: true })
    mes!: number;
    @Column({ type: 'varchar', length: 100 })
    nombre!: string;
    @Column({ type: 'date' })
    fecha_inicio!: string;
    @Column({ type: 'date' })
    fecha_fin!: string;
    @Column({ type: 'enum', enum: ['ABIERTO','CERRADO','BLOQUEADO'], default: 'ABIERTO' })
    estado!: string;
    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    cerrado_by!: string | null;
    @Column({ type: 'datetime', nullable: true })
    cerrado_at!: Date | null;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
