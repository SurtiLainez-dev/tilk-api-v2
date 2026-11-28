import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'tk2_ct_gastos' })
export class Tk2CtGastos {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    caja_chica_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    tipo_gasto_id!: string;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    proveedor_id!: string | null;

    @Column({ type: 'bigint', unsigned: true })
    partida_id!: string;

    @Column({ type: 'date' })
    fecha!: string;

    @Column({ type: 'varchar', length: 500 })
    detalle!: string;

    @Column({ type: 'varchar', length: 500, nullable: true })
    comprobante!: string | null;

    @Column({ type: 'varchar', length: 150, nullable: true })
    referencia!: string | null;

    @Column({ type: 'bigint', unsigned: true, nullable: true, unique: true })
    recibo_pago_id!: string | null;

    @Column({ type: 'decimal', precision: 18, scale: 2 })
    importe!: string;

    @Column({ type: 'enum', enum: ['REGISTRADO', 'REVERTIDO'], default: 'REGISTRADO' })
    estado!: 'REGISTRADO' | 'REVERTIDO';

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    revisado_por!: string | null;

    @Column({ type: 'datetime', nullable: true })
    revisado_at!: Date | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    comentario_revision!: string | null;

    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
