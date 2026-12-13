import {
  Module,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
  Header,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { PermisosModule } from '../../common/permisos/permisos.module.js';
import { TrasladosService } from './traslados.service.js';
import type { Datos } from './flujo.js';

@Controller('logistica/traslados')
class TrasladosController {
  constructor(private servicio: TrasladosService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  listar(
    @Req() r: AuthenticatedRequest,
    @Query('panel') panel: string,
    @Query('id') id?: string,
  ) {
    return this.servicio.leer(String(r.user.id), panel, id);
  }
  @Get('catalogos')
  @Header('Cache-Control', 'private, no-store')
  catalogos(@Req() r: AuthenticatedRequest) {
    return this.servicio.catalogos(String(r.user.id));
  }
  @Get('inventario')
  @Header('Cache-Control', 'private, no-store')
  inventario(@Req() r: AuthenticatedRequest, @Query('origen') origen: string) {
    return this.servicio.inventario(String(r.user.id), origen);
  }
  @Get('articulos')
  buscar(
    @Req() r: AuthenticatedRequest,
    @Query('origen') origen: string,
    @Query('q') q: string,
  ) {
    return this.servicio.buscar(String(r.user.id), origen, q);
  }
  @Post()
  crear(@Req() r: AuthenticatedRequest, @Body() d: Datos) {
    return this.servicio.crear(String(r.user.id), d);
  }
  @Post(':id/:accion')
  @UseInterceptors(
    FileInterceptor('archivo', {
      limits: { fileSize: 40 * 1024 * 1024, files: 1 },
    }),
  )
  cambiar(
    @Req() r: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('accion') accion: string,
    @Body() d: Datos,
    @UploadedFile() f?: Express.Multer.File,
  ) {
    return this.servicio.cambiar(String(r.user.id), id, accion, d, f);
  }
}
@Module({
  imports: [PermisosModule],
  controllers: [TrasladosController],
  providers: [TrasladosService],
})
export class TrasladosModule {}
