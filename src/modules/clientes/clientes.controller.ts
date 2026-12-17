
import {
    Controller,
    Body,
    Get,
    Post,
    Query,
    Req,
} from '@nestjs/common';
import { ClientesBusquedaService } from './clientes-busqueda.service.js';
import { ClientesPerfilService } from './clientes-perfil.service.js';
import { PermisosService } from '../../common/permisos/permisos.service.js';

@Controller('clientes')
export class ClientesController {
    constructor(
        private readonly clientesBusquedaService: ClientesBusquedaService,
        private readonly perfiles: ClientesPerfilService,
        private readonly permisos: PermisosService,
    ) {}

    @Get('buscar')
    buscar(@Query('buscar') buscar: string) {
        return this.clientesBusquedaService.buscar(buscar);
    }

    @Post('perfil/campo')
    async editar(@Req() request: { user: { id: number } }, @Body() body: Record<string, unknown>) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'tilk');
        return this.perfiles.editar(body?.cliente_id, body?.field, body?.value);
    }

    @Post('perfil/migrar')
    async migrar(@Req() request: { user: { id: number } }, @Body('id') id: unknown) {
        await this.permisos.verificarAccesoModulo(request.user.id, 'tilk');
        return this.perfiles.migrar(id);
    }
}
