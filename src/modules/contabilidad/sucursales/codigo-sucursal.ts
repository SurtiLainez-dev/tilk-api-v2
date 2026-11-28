/** Código estable compartido por el aprovisionamiento y los tipos de gasto. */
export function sufijoCuentaSucursal(sucursalId: string): string {
    return `.S${BigInt(sucursalId).toString(36).toUpperCase()}`;
}
