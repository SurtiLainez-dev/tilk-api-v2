import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('traslados_internos')
export class Traslado {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true }) id!: string;
  @Column({ type: 'bigint', unsigned: true }) origen!: string;
  @Column({ type: 'bigint', unsigned: true }) destino!: string;
  @Column({ type: 'bigint', unsigned: true }) creador!: string;
  @Column({ type: 'varchar', length: 24 }) fase!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) envia!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) conductor!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) recibe!:
    string | null;
  @Column({ type: 'date', nullable: true }) fecha!: string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  motivo_traslado_id!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) motivo!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) retorno_de!:
    string | null;
  @Column({ type: 'datetime' }) creado!: Date;
  @Column({ type: 'datetime' }) actualizado!: Date;
}

@Entity('traslado_lineas')
export class Linea {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true }) id!: string;
  @Column({ type: 'bigint', unsigned: true }) traslado!: string;
  @Column({ type: 'bigint', unsigned: true }) articulo!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) remision!:
    string | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) serie!:
    string | null;
  @Column({ type: 'int' }) estado!: number;
  @Column({ type: 'int' }) cantidad!: number;
  @Column({ type: 'int', nullable: true }) llevar!: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) motivo!:
    string | null;
  @Column({ type: 'int', nullable: true }) detalle!: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) comentario!:
    string | null;
  @Column({ type: 'int', nullable: true }) devolver!: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) revision!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) en_transito!:
    string | null;
}

@Entity('traslado_evidencias')
export class Evidencia {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true }) id!: string;
  @Column({ type: 'bigint', unsigned: true }) traslado!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) linea!:
    string | null;
  @Column({ type: 'bigint', unsigned: true }) autor!: string;
  @Column({ type: 'varchar', length: 24 }) tipo!: string;
  @Column({ type: 'varchar', length: 255 }) ruta!: string;
  @Column({ type: 'int' }) video!: number;
  @Column({ type: 'datetime' }) creado!: Date;
}

@Entity('traslado_historial')
export class Evento {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true }) id!: string;
  @Column({ type: 'bigint', unsigned: true }) traslado!: string;
  @Column({ type: 'bigint', unsigned: true }) autor!: string;
  @Column({ type: 'varchar', length: 24 }) accion!: string;
  @Column({ type: 'datetime' }) creado!: Date;
}
