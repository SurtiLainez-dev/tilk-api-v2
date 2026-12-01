import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';
import { AltaDto, AltaLocalidadDto, PinDto } from './direcciones.dto.js';
import { DireccionesService } from './direcciones.service.js';

@Controller('direcciones/catalogo')
export class DireccionesController {
  constructor(
    private readonly direcciones: DireccionesService,
    private readonly permisos: PermisosService,
  ) {}

  @Get()
  async catalogo(@Req() request: AuthenticatedRequest) {
    await this.permisos.verificarAccesoModulo(request.user.id, 'direcciones');
    return this.direcciones.catalogo();
  }

  @Post('localidades')
  async crearLocalidad(@Req() request: AuthenticatedRequest, @Body() dto: AltaLocalidadDto) {
    await this.permisos.verificarAccesoModulo(request.user.id, 'direcciones');
    return this.direcciones.crearLocalidad(dto);
  }

  @Post('colonias')
  async crearColonia(@Req() request: AuthenticatedRequest, @Body() dto: AltaDto) {
    await this.permisos.verificarAccesoModulo(request.user.id, 'direcciones');
    return this.direcciones.crearColonia(dto);
  }

  @Patch(':tipo/:id/pin')
  async guardarPin(
    @Req() request: AuthenticatedRequest, @Param('tipo') tipo: string,
    @Param('id') id: string, @Body() dto: PinDto,
  ) {
    await this.permisos.verificarAccesoModulo(request.user.id, 'direcciones');
    if ((tipo !== 'localidades' && tipo !== 'colonias') || !/^[1-9][0-9]{0,19}$/.test(id)) {
      throw new BadRequestException('El registro indicado no es válido.');
    }
    return this.direcciones.guardarPin(tipo, id, dto);
  }
}
