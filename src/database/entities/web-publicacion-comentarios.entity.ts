import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('web_publicacion_comentarios')
export class WebPublicacionComentarios {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;

    @Column({ type: 'bigint', unsigned: true })
    publicacion_id!: string;

    @Column({ type: 'varchar', length: 80 })
    nombre!: string;

    @Column({ type: 'varchar', length: 1500 })
    mensaje!: string;

    @Column({ type: 'enum', enum: ['PENDIENTE', 'APROBADO', 'OCULTO'], default: 'PENDIENTE' })
    estado!: 'PENDIENTE' | 'APROBADO' | 'OCULTO';

    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
}
