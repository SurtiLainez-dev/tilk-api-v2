import { BadRequestException } from '@nestjs/common';
const MAX = 99999999999999999999n;
export function dineroACentavos(valor: string): bigint {
    if (typeof valor !== 'string' || !/^\d{1,18}(\.\d{1,2})?$/.test(valor)) throw new BadRequestException('Monto inválido.');
    const [e,d=''] = valor.split('.'); return BigInt(e)*100n+BigInt(d.padEnd(2,'0'));
}
export function centavosADinero(n: bigint): string {
    if(n<0n || n>MAX) throw new BadRequestException('Monto fuera de rango.');
    return `${n/100n}.${(n%100n).toString().padStart(2,'0')}`;
}
export const normalizarDinero = (v:string) => centavosADinero(dineroACentavos(v));
export const sumarDinero = (v:string[]) => centavosADinero(v.reduce((a,b)=>a+dineroACentavos(b),0n));
