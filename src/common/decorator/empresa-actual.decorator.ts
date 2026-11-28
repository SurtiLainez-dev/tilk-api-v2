import { createParamDecorator, ExecutionContext, UnauthorizedException, ForbiddenException } from '@nestjs/common';

export const EmpresaActual = createParamDecorator(
    (_data: unknown, context: ExecutionContext): string => {

        const request = context.switchToHttp().getRequest();

        const usuario = request.user;

        if (!usuario) throw new UnauthorizedException('Usuario no autenticado.');

        const empresaId = String(usuario.datos_empresa_id ?? '');

        if (!/^[1-9]\d*$/.test(empresaId)) {
            throw new ForbiddenException('El usuario no tiene una empresa asignada.');
        }

        return empresaId;

    },
);