import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'tk2_ct_recibos_pago' })
export class Tk2CtRecibosPago {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    caja_chica_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    caja_general_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    tipo_gasto_id!: string;

    @Column({ type: 'bigint', unsigned: true })
    solicitado_por!: string;

    @Column({ type: 'char', length: 36 })
    operacion!: string;

    @Column({ type: 'varchar', length: 40, nullable: true })
    correlativo!: string | null;

    @Column({ type: 'char', length: 64, select: false })
    token_hash!: string;

    @Column({ type: 'datetime' })
    token_expira!: Date;

    @Column({ type: 'varchar', length: 160 })
    beneficiario!: string;

    @Column({ type: 'varchar', length: 160 })
    pagado_por!: string;

    @Column({ type: 'varchar', length: 500 })
    concepto!: string;

    @Column({ type: 'varchar', length: 160 })
    lugar!: string;

    @Column({ type: 'date' })
    fecha!: string;

    @Column({ type: 'decimal', precision: 18, scale: 2 })
    importe!: string;

    @Column({ type: 'enum', enum: ['PENDIENTE','APROBADO','RECHAZADO'], default: 'PENDIENTE' })
    estado!: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO';

    @Column({ type: 'enum', enum: ['PENDIENTE','ENVIADA','PARCIAL','ERROR'], default: 'PENDIENTE' })
    notificacion!: 'PENDIENTE' | 'ENVIADA' | 'PARCIAL' | 'ERROR';

    @Column({ type: 'bigint', unsigned: true, nullable: true })
    resuelto_por!: string | null;

    @Column({ type: 'datetime', nullable: true })
    resuelto_at!: Date | null;

    @Column({ type: 'varchar', length: 500, nullable: true })
    comentario!: string | null;

    @Column({ type: 'json', nullable: true })
    auditoria!: Record<string, unknown> | null;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
