export function esDevolucionCajaChica(documento: number, tipo: number, formaPago: number): boolean {
    // El histórico registra las devoluciones con forma 8 y TK2 con forma 3.
    return documento === 6 && tipo === 0 && (formaPago === 8 || formaPago === 3);
}
