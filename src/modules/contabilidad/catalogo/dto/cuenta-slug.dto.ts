import { IsUUID } from 'class-validator';

export class CuentaSlugDto {

    @IsUUID()
    slug: string;

}