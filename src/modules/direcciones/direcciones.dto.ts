import { IsIn, IsNotEmpty, IsNumber, IsString, Length, Matches, Max, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';

export class PinDto {
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  lon!: number;
}

export class AltaDto {
  @IsString()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsNotEmpty()
  @Length(1, 60)
  nombre!: string;

  @IsString()
  @Matches(/^[1-9][0-9]{0,19}$/)
  padreId!: string;

  @ValidateIf(dto => dto.lat !== undefined || dto.lon !== undefined)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ValidateIf(dto => dto.lat !== undefined || dto.lon !== undefined)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lon?: number;
}

export class AltaLocalidadDto extends AltaDto {
  @IsIn(['Ciudad', 'Aldea', 'Caserio'])
  tipo!: string;
}
