import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';

const entidades: Record<string, string> = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
};

export function escaparHtml(valor: unknown): string {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => entidades[caracter]);
}

export function completarHtml(plantilla: string, valores: Record<string, string>): string {
    return plantilla.replace(/\{\{([A-Z_]+)\}\}/g, (_, clave: string) => {
        if (!Object.hasOwn(valores, clave)) throw new Error('Campo de plantilla sin valor: ' + clave);
        return valores[clave];
    });
}

export async function generarPdfHtml(
    nombre: 'recibo-pago' | 'partida-contable' | 'libro-diario',
    datos: Record<string, string>,
    paginar = false,
): Promise<Buffer> {
    const [plantilla, logo, pie] = await Promise.all([
        readFile(new URL('./templates/' + nombre + '.html', import.meta.url), 'utf8'),
        readFile(new URL('../../contabilidad/partidas/assets/logo-lainez.png', import.meta.url)),
        paginar ? readFile(new URL('./templates/pie-pagina-contable.html', import.meta.url), 'utf8') : undefined,
    ]);
    const html = completarHtml(plantilla, { ...datos, LOGO: 'data:image/png;base64,' + logo.toString('base64') });
    return imprimirHtmlCarta(html, pie);
}

export async function imprimirHtmlCarta(html: string, pie?: string): Promise<Buffer> {
    const browser = await puppeteer.launch({
        headless: true,
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    try {
        const page = await browser.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on('request', request => {
            void (request.url().startsWith('data:') ? request.continue() : request.abort()).catch(() => {});
        });
        await page.setContent(html, { waitUntil: 'load' });
        return Buffer.from(await page.pdf({
            format: 'Letter',
            preferCSSPageSize: true,
            printBackground: true,
            displayHeaderFooter: Boolean(pie),
            headerTemplate: '<span></span>',
            footerTemplate: pie,
        }));
    } finally {
        await browser.close();
    }
}

