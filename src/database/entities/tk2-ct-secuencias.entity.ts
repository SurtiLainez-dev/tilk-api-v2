import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
@Entity({ name: 'tk2_ct_secuencias' })
export class Tk2CtSecuencias {
    @PrimaryColumn({ type: 'bigint', unsigned: true })
    empresa_id!: string;
    @PrimaryColumn({ type: 'smallint', unsigned: true })
    ejercicio!: number;
    @Column({ type: 'bigint', unsigned: true, default: 0 })
    ultimo_numero!: string;
    @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP', onUpdate: 'CURRENT_TIMESTAMP' })
    updated_at!: Date;
}
