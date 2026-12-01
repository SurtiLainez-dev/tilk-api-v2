import { Type, Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsString, Length, Matches, ValidateNested } from 'class-validator';

export class ComentarioAuditoriaDto {
    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @Length(1, 255)
    comentario!: string;
}

class MovimientoAuditoriaDto {
    @IsString()
    @Matches(/^[1-9][0-9]{0,19}$/)
    id!: string;

    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @Length(1, 200)
    referencia!: string;
}

export class RevisarMovimientosDto {
    @IsArray()
    @ArrayNotEmpty()
    @ValidateNested({ each: true })
    @Type(() => MovimientoAuditoriaDto)
    movimientos!: MovimientoAuditoriaDto[];
}
