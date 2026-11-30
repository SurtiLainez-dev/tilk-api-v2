import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Colaboradors, Users } from '../../database/entities/index.js';
import { CloudronService } from './cloudron.service.js';
import type { CrearUsuarioBuzonDto } from './usuarios-buzones.controller.js';
import { UsuariosPasswordService } from './usuarios-password.service.js';

@Injectable()
export class UsuariosBuzonesService {
    constructor(
        @InjectRepository(Users) private readonly users: Repository<Users>,
        private readonly cloudron: CloudronService,
        private readonly passwords: UsuariosPasswordService,
    ) {}

    async listar(actorId: string) {
        const admin = await this.administrador(this.users, actorId);
        if (!this.cloudron.enabled) return { habilitado: false, buzones: [] };

        const buzones = await this.cloudron.listarBuzones();
        const usuarios = await this.users.find({
            select: {
                id: true, email: true, usuario: true, estado: true, cliente_id: true,
                tipo_usuario_id: true, colaborador_id: true, datos_empresa_id: true,
            },
        });
        const porCorreo = new Map<string, Users[]>();
        for (const usuario of usuarios) {
            const email = usuario.email.trim().toLowerCase();
            const registrados = porCorreo.get(email) ?? [];
            registrados.push(usuario);
            porCorreo.set(email, registrados);
        }

        return {
            habilitado: true,
            buzones: buzones.map(buzon => {
                const email = this.direccion(buzon);
                const registrados = porCorreo.get(email) ?? [];
                const activos = registrados.filter(usuario => Number(usuario.estado) === 1);
                const protegido = registrados.some(usuario => !this.transferible(usuario, admin));
                return {
                    email,
                    en_uso: activos.length > 0,
                    usuarios_activos: protegido ? [] : activos.map(usuario => ({ id: String(usuario.id), usuario: usuario.usuario })),
                    disponible: buzon.active && email.length <= 50 && !protegido,
                };
            }).sort((a, b) => a.email.localeCompare(b.email)),
        };
    }

    async crear(actorId: string, payload: CrearUsuarioBuzonDto) {
        await this.administrador(this.users, actorId);
        const email = payload.email.trim().toLowerCase();
        const buzones = await this.cloudron.listarBuzones();
        if (!buzones.some(buzon => buzon.active && this.direccion(buzon) === email)) {
            throw new BadRequestException('Selecciona un buzón activo de Cloudron.');
        }

        const acceso = await this.passwords.preparar(email, true);

        try {
            await this.users.manager.transaction('SERIALIZABLE', async manager => {
                const users = manager.getRepository(Users);
                const admin = await this.administrador(users, actorId);
                const colaborador = await manager.getRepository(Colaboradors).findOne({
                    where: { id: String(payload.colaborador_id) },
                    lock: { mode: 'pessimistic_write' },
                });
                if (!colaborador || Number(colaborador.estado) !== 1 || String(colaborador.sucursal_id) !== String(payload.sucursal_id)) {
                    throw new BadRequestException('El colaborador debe estar activo y pertenecer a la sucursal seleccionada.');
                }
                if (await users.existsBy([{ colaborador_id: colaborador.id }, { usuario: payload.usuario }])) {
                    throw new ConflictException('El colaborador o el nombre de usuario ya tiene una cuenta.');
                }

                const anteriores = await users.createQueryBuilder('u')
                    .select(['u.id', 'u.estado', 'u.tipo_usuario_id', 'u.cliente_id', 'u.colaborador_id', 'u.datos_empresa_id'])
                    .where('LOWER(TRIM(u.email)) = :email', { email })
                    .setLock('pessimistic_write')
                    .getMany();
                if (anteriores.some(usuario => !this.transferible(usuario, admin))) {
                    throw new ConflictException('Este correo está asociado a una cuenta protegida.');
                }
                const activos = anteriores.filter(usuario => Number(usuario.estado) === 1).map(usuario => String(usuario.id));
                if (activos.sort().join(',') !== [...payload.usuarios_activos].sort().join(',')) {
                    throw new ConflictException('La asignación del buzón cambió. Selecciónalo nuevamente para confirmar.');
                }

                const now = new Date();
                for (const anterior of anteriores) {
                    await users.update({ id: anterior.id, cliente_id: IsNull() }, {
                        email: `usuario-${anterior.id}@retirado.invalid`,
                        estado: 0,
                        email_verified_at: null,
                        remember_token: null,
                        mini_token: null,
                        cod_verificacion: null,
                        password_reset_hash: null,
                        password_reset_email: null,
                        password_reset_expires_at: null,
                        password_reset_cloudron: 0,
                        password_reset_intentos: 0,
                        cloudron_user_id: null,
                        updated_at: now,
                    });
                    await this.passwords.revocarTokens(manager, anterior.id);
                }

                await users.insert({
                    usuario: payload.usuario,
                    colaborador_id: colaborador.id,
                    email,
                    ...acceso.campos,
                    tipo_usuario_id: '3',
                    datos_empresa_id: admin.datos_empresa_id ?? undefined,
                    estado: 1,
                    created_at: now,
                    updated_at: now,
                });
            });
        } catch (error) {
            const code = (error as { driverError?: { code?: string } }).driverError?.code;
            if (code && ['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(code)) {
                throw new ConflictException('Hubo otro cambio simultáneo. Actualiza la lista e inténtalo de nuevo.');
            }
            throw error;
        }

        return { usuario: payload.usuario, email, token: acceso.token };
    }

    private direccion(buzon: { name: string; domain: string }) {
        return `${buzon.name}@${buzon.domain}`.toLowerCase();
    }

    private transferible(usuario: Users, admin: Users) {
        return Number(usuario.tipo_usuario_id) === 3 && usuario.cliente_id == null &&
            usuario.colaborador_id != null && usuario.datos_empresa_id === admin.datos_empresa_id;
    }

    private async administrador(users: Repository<Users>, id: string) {
        const admin = await users.findOne({
            where: { id },
            select: { id: true, estado: true, tipo_usuario_id: true, datos_empresa_id: true },
        });
        if (!admin || Number(admin.estado) !== 1 || Number(admin.tipo_usuario_id) !== 1) {
            throw new ForbiddenException('Se requiere una cuenta administradora activa.');
        }
        return admin;
    }
}
