import { Transform, Type } from 'class-transformer';
import { IsString, IsOptional, MaxLength, IsInt, Min, Max } from 'class-validator';

export class BuscarCuentasDto {

    @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
    @IsString()
    @MaxLength(160)
    buscar: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limite: number = 50;

}