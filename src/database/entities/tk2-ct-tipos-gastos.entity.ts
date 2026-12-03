import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'tk2_ct_tipos_gastos' })
export class Tk2CtTiposGastos {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    sucursal_id!: string;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    tk2_cuenta_id!: string | null;

    @Column({ type: 'varchar', length: 120 })
    nombre!: string;

    @Column({ type: 'varchar', length: 500, nullable: true })
    detalle!: string | null;

    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    updated_by!: string | null;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
