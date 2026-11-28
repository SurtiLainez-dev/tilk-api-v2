export interface MovimientoContableInput { cuentaId: string; sucursalId?: string | null; descripcion?: string | null; debe?: string; haber?: string; }
export interface RegistrarPartidaInput { empresaId: string; sucursalId?: string | null; usuarioId: string; fecha: string; concepto: string; modulo: string; tipoOperacion: string; referencia: string; claveOperacion: string; movimientos: MovimientoContableInput[]; }
export interface PartidaContableResultado { slug: string; correlativo: string; fecha: string; totalDebe: string; totalHaber: string; estado: 'CONTABILIZADA' | 'REVERTIDA'; existente: boolean; }
export interface RevertirPartidaInput { empresaId: string; usuarioId: string; partidaSlug: string; fecha: string; motivo: string; }
export interface CuentaContableConfigurada { id: string; slug: string; codigo: string; nombre: string; }
export interface MovimientoContableNormalizado { cuentaId: string; sucursalId: string | null; descripcion: string | null; debe: string; haber: string; }
