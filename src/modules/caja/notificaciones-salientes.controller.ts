import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query, Req } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthenticatedRequest } from '../../auth/guards/passport-auth.guard.js';
import { CajaRecibosWhatsappService } from './caja-recibos-whatsapp.service.js';

@Controller('admin/notificaciones-salientes')
export class NotificacionesSalientesController {
    constructor(private readonly db: DataSource, private readonly recibos: CajaRecibosWhatsappService) {}

    private async administrador(req: AuthenticatedRequest) {
        const [usuario] = await this.db.query('SELECT tipo_usuario_id, estado FROM users WHERE id = ?', [req.user.id]);
        if (Number(usuario?.tipo_usuario_id) !== 1 || Number(usuario?.estado) !== 1) {
            throw new ForbiddenException('Solo un administrador puede gestionar los envíos.');
        }
        return String(req.user.id);
    }

    @Get()
    @Header('Cache-Control', 'no-store')
    async listar(@Req() req: AuthenticatedRequest, @Query('antes') antes?: string) {
        await this.administrador(req);
        return this.recibos.listarNotificaciones(antes);
    }

    @Get(':id/destinatarios')
    @Header('Cache-Control', 'no-store')
    async destinatarios(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
        await this.administrador(req);
        return this.recibos.destinatariosReenvio(id);
    }

    @Post(':id/reenviar')
    @Header('Cache-Control', 'no-store')
    async reenviar(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
        const usuario = await this.administrador(req);
        return this.recibos.reenviarNotificacion(id, usuario, body?.telefono_id, body?.autorizacion, body?.operacion_id);
    }
}
