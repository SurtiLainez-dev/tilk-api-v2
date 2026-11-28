// Estas cuentas reciben una subcuenta por sucursal.
export const CAJA_GENERAL = '1.1.01.001';
export const CAJA_CHICA = '1.1.01.002';
export const PENDIENTE_DEPOSITO = '1.1.01.005';

export const MAESTRAS_CON_CAJAS = new Set([CAJA_GENERAL, CAJA_CHICA, PENDIENTE_DEPOSITO]);

export const CUENTAS_MAESTRAS = [
    CAJA_GENERAL, CAJA_CHICA, '1.1.01.003', '1.1.01.004', PENDIENTE_DEPOSITO,
    '1.1.01.006', '1.1.01.007',
    '1.1.02.001', '1.1.02.002', '1.1.03', '1.2.01',
    '2.1.01.001', '2.1.01.002', '2.1.02', '2.1.03',
    '4.1.01', '4.1.02', '4.1.03', '4.2', '5.1',
    '6.1.01', '6.1.02', '6.1.03', '6.1.04', '6.1.05', '6.1.06',
    '6.1.07', '6.1.08', '6.1.09', '6.1.10', '6.1.11',
    '6.2.01', '6.2.02',
];
