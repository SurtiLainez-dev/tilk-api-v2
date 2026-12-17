import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

const textos = new Map(Object.entries({
    nombres: 50, apellidos: 50, email: 60, rtn: 14, nacionalidad: 35, empresa_trabaja: 50,
    nombre_conyugue: 255, tiempo_domicilio: 255, tiempo_laborando: 255, otros_ingresos: 255,
}));
const enumerados = new Map(Object.entries({
    tipo_ingresos: ['ASALARIADO', 'NEGOCIO PROPIO', 'INFORMAL', 'REMESAS', 'ALQUILERES'],
    frecuencia_ingreso: ['DIARIO', 'SEMANAL', 'QUINCENAL', 'MENSUAL'],
    tipo_vivienda: ['CASA PROPIA', 'CASA FAMILIAR', 'CONDOMINIO DE APARTAMENTOS', 'APARTAMENTOS', 'GUARDERIA', 'CUARTO'],
}));
const numeros = new Map(Object.entries({
    salario: 9999999.99, porcentaje_datos: 99.9, cuanto_puede_pagar: 999999.99,
    cant_hijos: 2147483647, cant_dependientes: 2147483647, total_otros_ingresos: 999999.99,
}));
const binarios = ['is_trabaja', 'is_casa', 'contrato_laboral'];
const camposJson = ['detalles', 'archivos', 'telefonos', 'direcciones', 'notas'];
const camposEditables = [
    ...textos.keys(), ...enumerados.keys(), ...numeros.keys(), ...binarios, ...camposJson,
    'estado_civil', 'sexo', 'fecha_nacimiento',
];

function normalizar(valor: unknown): string {
    return String(valor ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function estadoCivil(valor: unknown): string | undefined {
    const estado = normalizar(valor);
    if (/^(SOLTER|SOLETR)[@OA]$/.test(estado)) return 'SOLTER@';
    if (/^CASAD[@OA]$/.test(estado)) return 'CASAD@';
    if (/^VIUD[@OA]$/.test(estado)) return 'VIUD@';
    if (estado === 'UNION LIBRE') return estado;
}

function valorBinario(valor: unknown): number | undefined {
    const clave = normalizar(valor);
    if (['1', 'SI', 'TRUE'].includes(clave)) return 1;
    if (['0', 'NO', 'FALSE'].includes(clave)) return 0;
}

function vivienda(valor: unknown): string | undefined {
    const clave = normalizar(valor).replace('CONDIMINIO', 'CONDOMINIO');
    return enumerados.get('tipo_vivienda')?.find(opcion => clave === opcion)
        ?? (clave === 'CUARTO COMPARTIDO' ? 'CUARTO' : undefined);
}

function parsearCampo(campo: string, valor: unknown): unknown {
    const limite = textos.get(campo);
    const maximo = numeros.get(campo);
    const opciones = enumerados.get(campo);
    const invalidar = () => new BadRequestException('El campo ' + campo + ' es inválido o no se puede editar.');
    const booleano = binarios.includes(campo);
    if (camposJson.includes(campo)) {
        if (valor === null || valor === '') return null;
        try {
            const json = typeof valor === 'string' ? JSON.parse(valor) : valor;
            if (json && typeof json === 'object') return json;
        } catch {
            throw invalidar();
        }
        throw invalidar();
    }
    if (limite === undefined && maximo === undefined && !opciones && !booleano
        && !['estado_civil', 'sexo', 'fecha_nacimiento'].includes(campo)) throw invalidar();
    if (valor !== null && !['string', 'number', 'boolean'].includes(typeof valor)) throw invalidar();
    const texto = String(valor ?? '').trim();
    if (!texto) {
        if (['nombres', 'tipo_vivienda', 'contrato_laboral'].includes(campo)) throw invalidar();
        return null;
    }
    if (limite !== undefined && typeof valor === 'string' && texto.length <= limite
        && (campo !== 'email' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(texto))) return texto;
    if (maximo !== undefined) {
        const precision = campo.startsWith('cant_') ? /^\d+$/ : campo === 'porcentaje_datos' ? /^\d+(\.\d)?$/ : /^\d+(\.\d{1,2})?$/;
        if (precision.test(texto) && Number(texto) <= maximo) return Number(texto);
    }
    if (booleano) {
        const numero = valorBinario(valor);
        if (numero !== undefined) return numero;
    }
    if (campo === 'sexo') {
        const sexo = ['MASCULINO', 'FEMENINO', 'EMPRESA'].indexOf(normalizar(valor)) + 1;
        if (sexo) return sexo;
        if (['1', '2', '3'].includes(texto)) return Number(texto);
    }
    if (campo === 'fecha_nacimiento' && /^\d{4}-\d{2}-\d{2}$/.test(texto)) {
        const fecha = new Date(texto);
        const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Tegucigalpa' }).format(new Date());
        if (Number.isFinite(+fecha) && fecha.toISOString().startsWith(texto) && texto < hoy) return texto;
    }
    const opcion = campo === 'estado_civil' ? (['SOLTERO', 'CASADA', 'CASADO'].includes(texto) ? texto : estadoCivil(valor))
        : campo === 'tipo_vivienda' ? vivienda(valor) : opciones?.find(item => item === normalizar(valor));
    if (opcion) return opcion;
    throw invalidar();
}

function interpretarDetalles(raw: unknown): Record<string, string | number | null> {
    let items = raw;
    try {
        for (let i = 0; i < 2 && typeof items === 'string'; i++) items = JSON.parse(items);
    } catch {
        throw new BadRequestException('Los detalles del cliente no contienen JSON válido.');
    }
    if (!Array.isArray(items) || !items.length) throw new BadRequestException('El cliente no tiene detalles para migrar.');
    const detalles = new Map<string, unknown>();
    for (const item of items) {
        if (typeof item?.detalle === 'string' && item.val != null) detalles.set(normalizar(item.detalle), item.val);
    }
    const update: Record<string, string | number | null> = {};
    const civil = estadoCivil(detalles.get('ESTADO CIVIL'));
    if (civil) update.estado_civil = civil;
    const tipo = vivienda(detalles.get('TIPO DE VIVIENDA'));
    if (tipo) update.tipo_vivienda = tipo;
    const contrato = valorBinario(detalles.get('CONTRATO LABORAL'));
    if (contrato !== undefined) update.contrato_laboral = contrato;
    for (const [etiqueta, campo] of [
        ['NOMBRE DEL CONYUGUE', 'nombre_conyugue'], ['NOMBRE DEL CONYUGE', 'nombre_conyugue'],
        ['TIEMPO LABORANDO', 'tiempo_laborando'], ['TIEMPO DOMICILIO', 'tiempo_domicilio'],
    ]) {
        if (!detalles.has(etiqueta)) continue;
        const valor = String(detalles.get(etiqueta)).trim();
        update[campo] = !valor || (campo === 'nombre_conyugue' && valor === '*') ? null : String(parsearCampo(campo, valor));
    }
    const monto = (etiqueta: string) => Number(String(detalles.get(etiqueta)).replace(/[^0-9.]/g, ''));
    for (const [etiqueta, campo] of [
        ['CANTIDAD DE HIJOS', 'cant_hijos'], ['CANTIDAD DE DEPENDIENTES', 'cant_dependientes'],
        ['TOTAL DE OTROS INGRESOS', 'total_otros_ingresos'],
    ]) {
        if (detalles.has(etiqueta)) update[campo] = Number(parsearCampo(campo, monto(etiqueta)));
    }
    if (!detalles.has('CANTIDAD DE HIJOS') && valorBinario(detalles.get('HIJOS')) === 0) update.cant_hijos = 0;
    if (detalles.has('OTROS INGRESOS')) {
        const cantidad = monto('OTROS INGRESOS');
        update.otros_ingresos = cantidad > 0 ? JSON.stringify([{ concepto: 'Otros', monto: cantidad }]) : null;
    }
    if (!Object.keys(update).length) throw new BadRequestException('Los detalles no contienen campos reconocidos para migrar.');
    return update;
}

@Injectable()
export class ClientesPerfilService {
    constructor(private readonly dataSource: DataSource) {}

    async obtenerEdicion(id: unknown) {
        const clienteId = this.validarId(id);
        const columnas = camposEditables.map(campo => campo === 'fecha_nacimiento'
            ? "DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento" : campo);
        const [cliente] = await this.dataSource.query(
            'SELECT identidad, ' + columnas.join(', ') + ' FROM clientes WHERE id = ?', [clienteId],
        );
        if (!cliente) throw new NotFoundException('Cliente no encontrado.');
        return cliente;
    }

    async editarCampos(id: unknown, cambios: unknown) {
        if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) {
            throw new BadRequestException('Indica los campos que deseas actualizar.');
        }
        const entradas = Object.entries(cambios);
        if (!entradas.length || entradas.length > camposEditables.length) {
            throw new BadRequestException('La cantidad de campos es inválida.');
        }
        const valores = Object.fromEntries(entradas.map(([campo, valor]) => [campo, parsearCampo(campo, valor)]));
        return this.conCliente(id, async (manager, _cliente, clienteId) => {
            await manager.update('clientes', { id: clienteId }, { ...valores, updated_at: new Date() });
            return { ok: true };
        });
    }

    async editar(id: unknown, campo: unknown, valor: unknown) {
        if (typeof campo !== 'string') throw new BadRequestException('Indica un campo para editar.');
        if (valor === undefined) throw new BadRequestException('Indica el valor del campo.');
        const value = parsearCampo(campo, valor);
        return this.conCliente(id, async (manager, _cliente, clienteId) => {
            await manager.update('clientes', { id: clienteId }, { [campo]: value, updated_at: new Date() });
            return { ok: true, field: campo, value };
        });
    }

    async migrar(id: unknown) {
        return this.conCliente(id, async (manager, cliente, clienteId) => {
            if (Number(cliente.migrado) === 1) return { ok: true, updated: {} };
            const updated = interpretarDetalles(cliente.detalles);
            await manager.update('clientes', { id: clienteId }, { ...updated, migrado: 1, updated_at: new Date() });
            return { ok: true, updated };
        });
    }

    private conCliente<T>(id: unknown, operacion: (
        manager: import('typeorm').EntityManager, cliente: { detalles: unknown; migrado: number }, clienteId: string,
    ) => Promise<T>) {
        const clienteId = this.validarId(id);
        return this.dataSource.transaction(async manager => {
            const [cliente] = await manager.query('SELECT detalles, migrado FROM clientes WHERE id = ? FOR UPDATE', [clienteId]);
            if (!cliente) throw new NotFoundException('Cliente no encontrado.');
            return operacion(manager, cliente, clienteId);
        });
    }

    private validarId(id: unknown) {
        const clienteId = String(id ?? '');
        if (!/^[1-9]\d{0,19}$/.test(clienteId)) throw new BadRequestException('Cliente inválido.');
        return clienteId;
    }
}
