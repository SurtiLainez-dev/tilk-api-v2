import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_configuraciones' })
export class Tk2CtConfiguraciones {
    @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
    id!: string;
    @Column({ type: 'char', length: 36 })
    slug!: string;
    @Column({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @Column({ type: 'varchar', length: 150 })
    clave!: string;
    @Column({ type: 'varchar', length: 150 })
    nombre!: string;
    @Column({ type: 'varchar', length: 500, nullable: true })
    descripcion!: string | null;
    @Column({ type: 'bigint', unsigned: true })
    cuenta_id!: string;
    @Column({ type: 'tinyint', default: 1 })
    activa!: number;
    @Column({ type: 'bigint', unsigned: true })
    created_by!: string;
    @Column({ type: 'bigint', unsigned: true, nullable: true })
    updated_by!: string | null;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
    created_at!: Date;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
