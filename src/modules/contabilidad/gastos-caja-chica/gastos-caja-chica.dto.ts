import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const ID = /^[1-9]\d{0,19}$/;
const MONTO = /^\d{1,8}(\.\d{1,2})?$/;

export class SolicitarReciboDto {
    @IsUUID() operacion!: string;
    @Matches(ID) tipo_gasto_id!: string;
    @Matches(MONTO) importe!: string;
    @IsString() @Matches(/\S/) @MaxLength(160) beneficiario!: string;
    @IsString() @Matches(/\S/) @MaxLength(160) pagado_por!: string;
    @IsString() @Matches(/\S/) @MaxLength(500) concepto!: string;
}

export class GastoCajaChicaDto {
    @IsUUID() operacion!: string;
    @Matches(ID) tipo_gasto_id!: string;
    @IsOptional() @Matches(ID) proveedor_id?: string | null;
    @Matches(MONTO) importe!: string;
    @IsString() @Matches(/\S/) @MaxLength(500) detalle!: string;
    @IsOptional() @IsString() @MaxLength(150) referencia?: string;
    @IsOptional() @Matches(ID) recibo_id?: string;
}

export class ResolverReciboDto {
    @IsIn(['APROBADO','RECHAZADO']) estado!: 'APROBADO' | 'RECHAZADO';
    @IsString() @Matches(/\S/) @MaxLength(500) comentario!: string;

}



export class ConsultarEnlaceReciboDto {
    @Matches(/^[a-f0-9]{64}$/) token!: string;
}

export class ResolverEnlaceReciboDto extends ResolverReciboDto {
    @Matches(/^[a-f0-9]{64}$/) token!: string;
    @IsEmail() @MaxLength(254) email!: string;
    @IsString() @Matches(/\S/) @MaxLength(255) password!: string;
}

