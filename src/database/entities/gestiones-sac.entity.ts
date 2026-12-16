import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

export type TipoPreguntaSac = 'estrellas' | 'opcion' | 'texto';

@Entity('sac_gestion_preguntas')
export class SacGestionPregunta {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ length: 400 }) texto!: string;
  @Column({ type: 'enum', enum: ['estrellas', 'opcion', 'texto'] })
  tipo!: TipoPreguntaSac;
  @Column({ type: 'json', nullable: true }) opciones!: string[] | null;
  @Column({ default: true }) requerida!: boolean;
  @Column({ default: true }) activa!: boolean;
  @Column({ type: 'int', unsigned: true }) orden!: number;
}

@Entity('sac_gestiones')
export class SacGestion {
  @PrimaryColumn({ type: 'bigint', unsigned: true }) venta_id!: string;
  @Column({ type: 'bigint', unsigned: true }) factura_id!: string;
  @Column({ type: 'date' }) fecha_venta!: string;
  @Column({ type: 'bigint', unsigned: true }) sucursal_id!: string;
  @Column({
    type: 'enum',
    enum: ['pendiente', 'en_curso', 'realizada'],
    default: 'pendiente',
  })
  estado!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) agente_id!:
    string | null;
  @Column({ type: 'datetime', nullable: true }) reserva_hasta!: Date | null;
  @Column({ type: 'json', nullable: true }) cuestionario!:
    SacGestionPregunta[] | null;
  @Column({ type: 'json', nullable: true }) respuestas!: Record<
    string,
    string | number
  > | null;
  @Column({ type: 'datetime', nullable: true }) finalizada_at!: Date | null;
  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  creado_at!: Date;
}

@Entity('sac_gestion_intentos')
export class SacGestionIntento {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true }) id!: string;
  @Column({ type: 'bigint', unsigned: true }) venta_id!: string;
  @Column({ type: 'bigint', unsigned: true }) agente_id!: string;
  @Column({ type: 'enum', enum: ['no_contesto', 'sin_telefono', 'completada'] })
  resultado!: string;
  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  creado_at!: Date;
}

@Entity('sac_gestion_cortes')
export class SacGestionCorte {
  @PrimaryColumn({ type: 'date' }) fecha!: string;
  @Column({ type: 'int', unsigned: true }) registradas!: number;
  @Column({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  ejecutado_at!: Date;
}
