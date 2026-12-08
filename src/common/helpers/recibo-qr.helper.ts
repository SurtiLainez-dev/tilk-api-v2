export const BASE_QR_RECIBO = 'https://surtilainez.com/surti/qr/';

export function urlQrRecibo(token: string): string {
    return BASE_QR_RECIBO + encodeURIComponent(token);
}
