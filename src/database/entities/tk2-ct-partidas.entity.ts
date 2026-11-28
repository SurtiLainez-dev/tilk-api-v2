import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_partidas' })
export class Tk2CtPartidas {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;
    @Column({ type: 'char', length: 36 })
    slug!: string;
    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @Column({ type: 'bigint', unsigned: true })
    periodo_id!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    sucursal_id!: string | null;
    @Column({ type: 'varchar', length: 40 })
    correlativo!: string;
    @Column({ type: 'date' })
    fecha!: string;
    @Column({ type: 'varchar', length: 500 })
    concepto!: string;
    @Column({ type: 'varchar', length: 60 })
    modulo!: string;
    @Column({ type: 'varchar', length: 80 })
    tipo_operacion!: string;
    @Column({ type: 'varchar', length: 150 })
    referencia!: string;
    @Column({ type: 'varchar', length: 191 })
    clave_operacion!: string;
    @Column({ type: 'char', length: 64 })
    hash_operacion!: string;
    @Column({ type: 'decimal', precision: 20, scale: 2 })
    total_debe!: string;
    @Column({ type: 'decimal', precision: 20, scale: 2 })
    total_haber!: string;
    @Column({ type: 'enum', enum: ['CONTABILIZADA','REVERTIDA'], default: 'CONTABILIZADA' })
    estado!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    partida_original_id!: string | null;
    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
