import { Column, Entity, PrimaryColumn } from 'typeorm';

export interface RecursoPublicacion {
    id: string;
    tipo: 'foto' | 'pdf';
    nombre: string;
    titulo: string;
    key: string;
    bytes: number;
}

export interface UbicacionPublicacion {
    nombre: string;
    latitud: number;
    longitud: number;
}

@Entity('web_publicacion_extras')
export class WebPublicacionExtras {
    @PrimaryColumn({ type: 'bigint', unsigned: true })
    publicacion_id!: string;

    @Column({ type: 'json' })
    recursos!: RecursoPublicacion[];

    @Column({ type: 'json' })
    productos!: string[];

    @Column({ type: 'json', nullable: true })
    ubicacion!: UbicacionPublicacion | null;

    @Column({ type: 'tinyint', default: 0 })
    comentarios_habilitados!: number;
}
