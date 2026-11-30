import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import { EntityManager, Repository } from 'typeorm';
import { Users } from '../../database/entities/index.js';
import { CloudronService } from './cloudron.service.js';

@Injectable()
export class UsuariosPasswordService {
    constructor(
        @InjectRepository(Users) private readonly users: Repository<Users>,
        private readonly cloudron: CloudronService,
    ) {}

    async preparar(email: string, cloudron: boolean) {
        if (cloudron && !this.cloudron.sincronizacionPassword) {
            throw new ServiceUnavailableException('Activa CLOUDRON_SYNC_PASSWORD en el backend para generar un enlace para este buzón.');
        }
        const ownerId = cloudron ? await this.cloudron.propietarioIndividual(email) : null;
        const token = randomBytes(32).toString('base64url');
        return {
            token,
            campos: {
                password: await this.hashPassword(randomBytes(32).toString('base64url')),
                password_reset_hash: this.hashToken(token),
                password_reset_email: email,
                password_reset_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
                password_reset_cloudron: ownerId ? 2 : 0,
                password_reset_intentos: 0,
                cloudron_user_id: ownerId,
            },
        };
    }

    async emitir(actorId: string, id: string) {
        const admin = await this.administrador(actorId);
        const usuario = await this.users.findOneBy({ id });
        this.validarDestino(usuario, admin);

        const email = usuario.email.trim().toLowerCase();
        const sincroniza = this.cloudron.enabled && (await this.cloudron.listarBuzones()).some(
            buzón => `${buzón.name}@${buzón.domain}`.toLowerCase() === email,
        );
        const acceso = await this.preparar(usuario.email, sincroniza);

        await this.users.manager.transaction(async manager => {
            const actual = await manager.createQueryBuilder(Users, 'usuario')
                .addSelect('usuario.cloudron_user_id')
                .where('usuario.id = :id', { id })
                .setLock('pessimistic_write')
                .getOne();
            this.validarDestino(actual, admin);
            if (actual.email !== usuario.email) throw new BadRequestException('El correo cambió. Vuelve a generar el enlace.');
            if (actual.cloudron_user_id && !acceso.campos.cloudron_user_id) {
                throw new ConflictException('El buzón vinculado no está disponible. Revisa la cuenta en Cloudron antes de generar el enlace.');
            }
            if (acceso.campos.cloudron_user_id && actual.cloudron_user_id !== acceso.campos.cloudron_user_id) {
                throw new ConflictException('Confirma el propietario en Vincular cuenta de Cloudron antes de generar el enlace.');
            }
            await manager.update(Users, id, {
                ...acceso.campos,
                cloudron_user_id: acceso.campos.cloudron_user_id ?? actual.cloudron_user_id,
                ...this.limpiarSesion(),
            });
            await this.revocarTokens(manager, id);
        });

        return { token: acceso.token };
    }

    async consultarVinculacion(actorId: string, id: string) {
        const admin = await this.administrador(actorId);
        return this.detalleVinculacion(admin, id);
    }

    private async detalleVinculacion(admin: Users, id: string) {
        const usuario = await this.users.findOne({
            where: { id },
            select: {
                id: true, email: true, estado: true, tipo_usuario_id: true, cliente_id: true,
                colaborador_id: true, datos_empresa_id: true, cloudron_user_id: true,
            },
        });
        this.validarDestino(usuario, admin);
        const cuenta = await this.cloudron.cuentaIndividual(usuario.email);
        return {
            email: usuario.email,
            cuenta,
            vinculada: usuario.cloudron_user_id === cuenta.id,
            sincronizacion_habilitada: this.cloudron.sincronizacionPassword,
        };
    }

    async vincular(actorId: string, id: string, email: string, ownerId: string) {
        const admin = await this.administrador(actorId);
        const vista = await this.detalleVinculacion(admin, id);
        if (vista.email !== email || vista.cuenta.id !== ownerId) {
            throw new ConflictException('Cambió el correo o su propietario. Vuelve a abrir la vinculación.');
        }
        try {
            await this.users.manager.transaction(async manager => {
                const actual = await manager.createQueryBuilder(Users, 'usuario')
                    .addSelect('usuario.cloudron_user_id')
                    .where('usuario.id = :id', { id })
                    .setLock('pessimistic_write')
                    .getOne();
                this.validarDestino(actual, admin);
                if (actual.email !== email) throw new ConflictException('El correo cambió. Vuelve a abrir la vinculación.');
                if (actual.cloudron_user_id === ownerId) return;
                await manager.update(Users, id, {
                    cloudron_user_id: ownerId,
                    password_reset_hash: null,
                    password_reset_email: null,
                    password_reset_expires_at: null,
                    password_reset_cloudron: 0,
                    password_reset_intentos: 0,
                    updated_at: new Date(),
                });
            });
        } catch (error) {
            if ((error as { driverError?: { code?: string } }).driverError?.code === 'ER_DUP_ENTRY') {
                throw new ConflictException('La cuenta de Cloudron ya está vinculada a otro usuario de Tilk.');
            }
            throw error;
        }
        return { ...vista, vinculada: true };
    }

    private async administrador(id: string) {
        const admin = await this.users.findOneBy({ id });
        if (!admin || Number(admin.estado) !== 1 || Number(admin.tipo_usuario_id) !== 1) {
            throw new ForbiddenException('Se requiere una cuenta administradora activa.');
        }
        return admin;
    }

    async consultar(token: string) {
        const usuario = await this.buscar(this.users.manager, token);
        return {
            email: usuario.email,
            sincroniza_cloudron: usuario.password_reset_cloudron === 2,
        };
    }

    async completar(token: string, password: string) {
        if (Buffer.byteLength(password, 'utf8') > 72 || password.includes('\0') || !password.trim()) {
            throw new BadRequestException('Usa una contraseña válida de hasta 72 bytes.');
        }

        const usuario = await this.users.manager.transaction(async manager => {
            const pendiente = await this.buscar(manager, token, true);
            if (pendiente.password_reset_intentos >= 10) {
                throw new HttpException('Se agotaron los intentos. Solicita un nuevo enlace.', 429);
            }
            await manager.increment(Users, { id: pendiente.id }, 'password_reset_intentos', 1);
            return pendiente;
        });

        const passwordHash = await this.hashPassword(password);
        await this.users.manager.transaction(async manager => {
            const actual = await this.buscar(manager, token, true);
            if (actual.email !== usuario.email || actual.id !== usuario.id) {
                throw new BadRequestException('El correo cambió. Solicita un nuevo enlace.');
            }
            if (actual.password_reset_cloudron === 2) {
                if (!actual.cloudron_user_id) throw new ConflictException('El enlace no tiene una cuenta de Cloudron vinculada.');
                await this.cloudron.cambiarPassword(actual.email, actual.cloudron_user_id, password);
            }
            await manager.update(Users, usuario.id, {
                ...this.limpiarSesion(),
                password: passwordHash,
                password_reset_hash: null,
                password_reset_email: null,
                password_reset_expires_at: null,
                password_reset_cloudron: 0,
                password_reset_intentos: 0,
            });
            await this.revocarTokens(manager, usuario.id);
        });
    }

    private async buscar(manager: EntityManager, token: string, lock = false) {
        const usuario = await manager.findOne(Users, {
            where: { password_reset_hash: this.hashToken(token), estado: 1 },
            select: {
                id: true, email: true, password_reset_email: true, password_reset_expires_at: true,
                password_reset_cloudron: true, password_reset_intentos: true, cloudron_user_id: true,
            },
            lock: lock ? { mode: 'pessimistic_write' } : undefined,
        });
        if (!usuario?.password_reset_expires_at || usuario.password_reset_email !== usuario.email ||
            usuario.password_reset_expires_at.getTime() <= Date.now()) {
            throw new BadRequestException('Este enlace no es válido o caducó. Solicita uno nuevo.');
        }
        if (usuario.password_reset_cloudron === 1) {
            throw new ConflictException('Solicita al administrador un enlace nuevo para establecer la contraseña de Tilk y del correo en un solo paso.');
        }
        return usuario;
    }

    private validarDestino(usuario: Users | null, admin: Users): asserts usuario is Users {
        if (!usuario || Number(usuario.estado) !== 1 || Number(usuario.tipo_usuario_id) !== 3 ||
            usuario.cliente_id != null || usuario.colaborador_id == null ||
            usuario.datos_empresa_id !== admin.datos_empresa_id) {
            throw new ForbiddenException('El restablecimiento está disponible para colaboradores activos de tu empresa.');
        }
    }

    private hashToken(token: string) {
        return createHash('sha256').update(token).digest('hex');
    }

    private async hashPassword(password: string) {
        return (await hash(password, 12)).replace(/^\$2b\$/, '$2y$');
    }

    private limpiarSesion() {
        return { remember_token: null, mini_token: null, cod_verificacion: null, updated_at: new Date() };
    }

    async revocarTokens(manager: EntityManager, id: string) {
        await manager.query(
            'UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL',
            [id],
        );
        await manager.query(
            'UPDATE oauth_refresh_tokens r JOIN oauth_access_tokens a ON a.id = r.access_token_id SET r.revoked = 1 WHERE a.user_id = ?',
            [id],
        );
        await manager.query('UPDATE oauth_access_tokens SET revoked = 1 WHERE user_id = ?', [id]);
    }
}


