export type ClaseCuentaContable =
    | 'ACTIVO'
    | 'PASIVO'
    | 'PATRIMONIO'
    | 'INGRESO'
    | 'COSTO'
    | 'GASTO';

export type NaturalezaCuentaContable =
    | 'DEUDORA'
    | 'ACREEDORA';

export interface CuentaContable {

    slug: string;
    codigo: string;
    nombre: string;
    descripcion: string | null;
    clase: ClaseCuentaContable;
    naturaleza: NaturalezaCuentaContable;
    nivel: number;
    permite_movimiento: boolean;
    activa: boolean;
    padre_slug: string | null;
    cantidad_hijas: number;
    tiene_hijas: boolean;

}

export interface CuentaContableRow {

    slug: string;
    codigo: string;
    nombre: string;
    descripcion: string | null;
    clase: ClaseCuentaContable;
    naturaleza: NaturalezaCuentaContable;
    nivel: number;
    permite_movimiento: number | boolean;
    activa: number | boolean;
    padre_slug: string | null;
    cantidad_hijas: number | string;

}

export interface CatalogoListadoRespuesta {

    cuentas: CuentaContable[];
    total: number;

}

export interface CatalogoDetalleRespuesta {

    cuenta: CuentaContable;

}

export interface CatalogoHijasRespuesta {

    padre: CuentaContable;
    cuentas: CuentaContable[];
    total: number;

}