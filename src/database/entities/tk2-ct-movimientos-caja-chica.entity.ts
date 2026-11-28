import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export const TIPOS_MOVIMIENTO_CAJA_CHICA = ['ASIGNACION_INICIAL', 'AUMENTO', 'GASTO', 'REVERSION'] as const;

@Entity({ name: 'tk2_ct_movimientos_caja_chica' })
export class Tk2CtMovimientosCajaChica {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    caja_chica_id!: string;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    caja_general_id!: string | null;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    gasto_id!: string | null;

    @Column({ type: 'bigint', unsigned: true })
    partida_id!: string;

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    movimiento_original_id!: string | null;

    @Column({ type: 'enum', enum: [...TIPOS_MOVIMIENTO_CAJA_CHICA] })
    tipo!: typeof TIPOS_MOVIMIENTO_CAJA_CHICA[number];

    @Column({ type: 'decimal', precision: 18, scale: 2 })
    importe!: string;

    @Column({ type: 'decimal', precision: 18, scale: 2 })
    saldo_anterior!: string;

    @Column({ type: 'decimal', precision: 18, scale: 2 })
    saldo_posterior!: string;

    @Column({ type: 'date' })
    fecha!: string;

    @Column({ type: 'date', nullable: true })
    fecha_cierre_programada!: string | null;

    @Column({ type: 'json', nullable: true })
    fondo_anterior!: { inicial: string | null; actual: string | null; asignacion: string | null; finalizacion: string | null } | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    observacion!: string | null;

    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
