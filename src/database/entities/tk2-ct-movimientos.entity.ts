import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_movimientos' })
export class Tk2CtMovimientos {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;
    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @Column({ type: 'bigint', unsigned: true })
    partida_id!: string;
    @Column({ type: 'bigint', unsigned: true })
    cuenta_id!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    sucursal_id!: string | null;
    @Column({ type: 'smallint', unsigned: true })
    linea!: number;
    @Column({ type: 'varchar', length: 500, nullable: true })
    descripcion!: string | null;
    @Column({ type: 'decimal', precision: 20, scale: 2, default: 0.00 })
    debe!: string;
    @Column({ type: 'decimal', precision: 20, scale: 2, default: 0.00 })
    haber!: string;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
