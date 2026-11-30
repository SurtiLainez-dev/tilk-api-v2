import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';

interface CloudronMailbox {
    name: string;
    domain: string;
    active: boolean;
    ownerType: string;
    ownerId: string;
}

@Injectable()
export class CloudronService {
    get enabled() {
        return process.env.CLOUDRON_ENABLED?.toLowerCase() === 'true';
    }

    get sincronizacionPassword() {
        return process.env.CLOUDRON_SYNC_PASSWORD?.toLowerCase() === 'true';
    }

    async propietarioIndividual(email: string) {
        return (await this.cuentaIndividual(email)).id;
    }

    async cuentaIndividual(email: string) {
        const buzones = await this.listarBuzones();
        const buzon = buzones.find(b => `${b.name}@${b.domain}`.toLowerCase() === email.trim().toLowerCase());
        if (!buzon?.active || buzon.ownerType !== 'user' || !buzon.ownerId ||
            buzones.some(b => b !== buzon && b.ownerId === buzon.ownerId)) {
            throw new ConflictException('El buzón debe estar activo y tener un propietario individual sin otros buzones.');
        }
        const respuesta = await this.get<{ user?: CloudronUser } & Partial<CloudronUser>>(`users/${encodeURIComponent(buzon.ownerId)}`);
        const usuario = respuesta.user ?? respuesta;
        if (usuario.id !== buzon.ownerId || usuario.role !== 'user' || usuario.active !== true || usuario.source) {
            throw new ConflictException('Cloudron debe administrar una cuenta de usuario ordinaria y activa para este buzón.');
        }
        return { id: buzon.ownerId, usuario: usuario.username || buzon.ownerId };
    }

    async cambiarPassword(email: string, ownerId: string, password: string) {
        if (!this.sincronizacionPassword) {
            throw new ServiceUnavailableException('La sincronización de contraseña está deshabilitada.');
        }
        if (await this.propietarioIndividual(email) !== ownerId) {
            throw new ConflictException('El propietario del buzón cambió. Solicita un nuevo enlace al administrador.');
        }
        const response = await this.solicitar(`users/${encodeURIComponent(ownerId)}/password`, password);
        if (response.status === 400 || response.status === 422) {
            throw new BadRequestException('Cloudron rechazó la contraseña. Elige otra contraseña y vuelve a intentarlo.');
        }
        if (!response.ok) {
            throw new ServiceUnavailableException(`Cloudron no confirmó el cambio de contraseña (HTTP ${response.status}).`);
        }
    }

    async listarBuzones(): Promise<CloudronMailbox[]> {
        const { domains } = await this.get<{ domains: { domain: string }[] }>('mail');
        const listas = await Promise.all(domains.map(({ domain }) => this.listarPorDominio(domain)));
        return listas.flat();
    }

    private async listarPorDominio(domain: string): Promise<CloudronMailbox[]> {
        const path = `mail/${encodeURIComponent(domain)}/mailboxes`;
        const porPagina = 100;
        const buzones: CloudronMailbox[] = [];
        for (let pagina = 1; ; pagina++) {
            const { mailboxes } = await this.get<{ mailboxes: CloudronMailbox[] }>(
                `${path}?page=${pagina}&per_page=${porPagina}`,
            );
            buzones.push(...mailboxes);
            if (mailboxes.length < porPagina) return buzones;
        }
    }

    private async get<T>(path: string): Promise<T> {
        const response = await this.solicitar(path);
        if (!response.ok) {
            throw new ServiceUnavailableException(`Cloudron devolvió HTTP ${response.status} al consultar sus datos.`);
        }
        return await response.json() as T;
    }

    private async solicitar(path: string, password?: string): Promise<Response> {
        const base = process.env.CLOUDRON_BASE_URL?.trim();
        const token = process.env.CLOUDRON_API_TOKEN?.trim();
        const timeout = Number(process.env.CLOUDRON_API_TIMEOUT || 15000);
        if (!this.enabled || !base || !token || !Number.isInteger(timeout) || timeout < 1 || timeout > 30000) {
            throw new ServiceUnavailableException('La integración con Cloudron no está configurada.');
        }

        try {
            const url = new URL(base);
            if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
            return await fetch(new URL(`/api/v1/${path}`, url), {
                headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
                ...(password !== undefined && {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password }),
                }),
                redirect: 'error',
                signal: AbortSignal.timeout(timeout),
            });
        } catch {
            throw new ServiceUnavailableException('No se pudo completar la comunicación con Cloudron.');
        }
    }
}

interface CloudronUser {
    id: string;
    username: string;
    role: string;
    active: boolean;
    source?: string;
}
