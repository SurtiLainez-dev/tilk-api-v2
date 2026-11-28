import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class FondearCajaChicaDto {
    @IsIn(['ASIGNACION_INICIAL', 'AUMENTO'])
    tipo!: 'ASIGNACION_INICIAL' | 'AUMENTO';

    @IsString()
    @Matches(/\S/)
    @MaxLength(100)
    caja_slug!: string;

    @Matches(/^\d{1,8}(\.\d{1,2})?$/)
    importe!: string;

    @IsOptional()
    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    fecha_cierre?: string;

    @IsUUID()
    operacion!: string;
}

export class RevertirFondeoDto {
    @IsString()
    @Matches(/\S/)
    @MaxLength(250)
    motivo!: string;
}
