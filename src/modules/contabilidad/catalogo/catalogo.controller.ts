import { Controller, Get, Param, Query, ValidationPipe } from '@nestjs/common';

import { CatalogoService } from './catalogo.service.js';
import { BuscarCuentasDto } from './dto/buscar-cuentas.dto.js';
import { CuentaSlugDto } from './dto/cuenta-slug.dto.js';

@Controller('contabilidad/catalogo')
export class CatalogoController {

    private readonly empresaId = '1';

    constructor(private readonly catalogoService: CatalogoService) {}

    @Get()
    obtenerRaices() { return this.catalogoService.obtenerRaices(this.empresaId); }

    @Get('buscar')
    buscar(@Query(new ValidationPipe({ transform: true, whitelist: true })) dto: BuscarCuentasDto) { return this.catalogoService.buscar(this.empresaId, dto); }

    @Get(':slug/hijas')
    obtenerHijas(@Param(new ValidationPipe({ transform: true })) dto: CuentaSlugDto) { return this.catalogoService.obtenerHijas(this.empresaId, dto.slug); }

    @Get(':slug')
    obtenerCuenta(@Param(new ValidationPipe({ transform: true })) dto: CuentaSlugDto) { return this.catalogoService.obtenerCuenta(this.empresaId, dto.slug); }

}