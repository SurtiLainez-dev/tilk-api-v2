import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Tk2CtMovimientosCajaChica } from './tk2-ct-movimientos-caja-chica.entity.js';

@Entity('tk2_ct_comentarios_caja_chica')
@Index('idx_tk2_cc_comentario_mov', ['movimiento_id', 'id'])
export class Tk2CtComentariosCajaChica {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    movimiento_id!: string;

    @ManyToOne(() => Tk2CtMovimientosCajaChica, { nullable: false })
    @JoinColumn({ name: 'movimiento_id', foreignKeyConstraintName: 'fk_tk2_cc_comentario_mov' })
    movimiento!: Tk2CtMovimientosCajaChica;

    @Column({ type: 'bigint', unsigned: true })
    usuario_id!: string;

    @Column({ type: 'varchar', length: 2000 })
    comentario!: string;

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
