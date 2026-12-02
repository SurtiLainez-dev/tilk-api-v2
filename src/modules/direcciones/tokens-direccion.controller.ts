import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { Public } from '../../auth/decorators/public.decorator.js';
import { TokensDireccionService } from './tokens-direccion.service.js';

@Public()
@Controller('tilk/dir-token')
export class TokensDireccionController {
  constructor(private readonly tokens: TokensDireccionService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  validar(@Param('token') token: string) {
    return this.tokens.validar(token);
  }

  @Post(':token/capturar')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  capturar(@Param('token') token: string, @Body() coordenadas: Record<string, unknown> | undefined) {
    return this.tokens.capturar(token, coordenadas?.lat, coordenadas?.lng);
  }
}
