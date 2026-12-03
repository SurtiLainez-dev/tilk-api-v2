import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const ID = /^[1-9]\d{0,19}$/;

export class DatosTipoGastoDto {
    @IsString()
    @Matches(/\S/)
    @MaxLength(120)
    nombre!: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    detalle?: string | null;
}

export class CrearTipoGastoDto extends DatosTipoGastoDto {
    @Matches(ID)
    sucursal_id!: string;

    @IsIn(['SUBCUENTA', 'MAESTRA'])
    modo!: 'SUBCUENTA' | 'MAESTRA';

    @Matches(ID)
    cuenta_id!: string;
}

export class CrearMaestraGastoDto extends DatosTipoGastoDto {
    @IsIn(['6.1', '6.2'])
    grupo!: '6.1' | '6.2';

    @IsOptional()
    @IsBoolean()
    agrupadora?: boolean;

    @IsOptional()
    @Matches(ID)
    agrupadora_id?: string;
}

export class EditarTipoGastoDto extends DatosTipoGastoDto {
    @IsOptional()
    @Matches(ID)
    maestra_id?: string;
}
