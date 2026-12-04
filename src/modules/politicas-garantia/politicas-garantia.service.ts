import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { DataSource } from 'typeorm';
import { fechaHonduras } from '../../common/helpers/fecha.helper.js';
import { SpacesService } from '../spaces/spaces.service.js';

const tipos = ['PASO', 'CUIDADO', 'INCLUYE', 'EXCLUYE'] as const;
const prefijo = 'sac/politicas-garantia/';
interface Bloque { tipo: typeof tipos[number]; texto: string; imagenes: string[] }
export interface VersionGuardada {
    id: string; numero: number; nombre: string; meses: number; aplica_desde: string;
    estado: string; pdf_proveedor: string | null; contenido: string | Bloque[]; articulos: string | string[];
}

function id(valor: unknown) {
    if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor)) throw new BadRequestException('Selecciona un registro válido.');
    return valor;
}

function texto(valor: unknown, maximo: number) {
    if (typeof valor !== 'string' || valor.trim().length > maximo) throw new BadRequestException('Revisa el texto ingresado.');
    return valor.trim();
}

function json<T>(valor: string | T): T {
    return typeof valor === 'string' ? JSON.parse(valor) as T : valor;
}

function imagenValida(key: unknown): key is string {
    return typeof key === 'string' && /^sac\/politicas-garantia\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key);
}

@Injectable()
export class PoliticasGarantiaService {
    constructor(private readonly db: DataSource, private readonly spaces: SpacesService) {}

    async listar(buscar?: string) {
        const termino = '%' + (typeof buscar === 'string' ? buscar.trim().slice(0, 150) : '') + '%';
        const data = await this.db.query(`
            SELECT CAST(p.id AS CHAR) id, p.cod, p.nombre, pr.nombre proveedor,
                   (SELECT COUNT(*) FROM politica_garantia_versiones v WHERE v.politica_id=p.id AND v.estado='PUBLICADA') publicadas
            FROM politica_garantias p JOIN proveedors pr ON pr.id=p.proveedor_id
            WHERE p.nombre LIKE ? OR p.cod LIKE ? OR pr.nombre LIKE ? ORDER BY p.id DESC LIMIT 100
        `, [termino, termino, termino]);
        return { data };
    }

    async proveedores(buscar?: string) {
        const data = await this.db.query(`
            SELECT CAST(p.id AS CHAR) id, p.nombre FROM proveedors p WHERE p.nombre LIKE ? ORDER BY p.nombre LIMIT 50
        `, ['%' + (typeof buscar === 'string' ? buscar.trim().slice(0, 100) : '') + '%']);
        return { data };
    }

    async opciones(proveedor: string, buscar?: string) {
        const proveedorId = id(proveedor);
        const termino = '%' + (typeof buscar === 'string' ? buscar.trim().slice(0, 100) : '') + '%';
        const [contactos, articulos] = await Promise.all([
            this.db.query('SELECT CAST(id AS CHAR) id, nombre_completo nombre FROM contacto_proveedors WHERE proveedor_id=? ORDER BY nombre_completo', [proveedorId]),
            this.db.query(`
                SELECT DISTINCT CAST(a.id AS CHAR) id, a.nombre_articulo nombre, a.modelo
                FROM articulos a JOIN cuerpo_factura_proveedors d ON d.articulo_id=a.id
                JOIN factura_proveedors f ON f.id=d.factura_proveedor_id
                WHERE f.proveedor_id=? AND (a.nombre_articulo LIKE ? OR a.modelo LIKE ? OR a.codigo_sistema LIKE ?)
                ORDER BY a.nombre_articulo LIMIT 40
            `, [proveedorId, termino, termino, termino]),
        ]);
        return { contactos, articulos };
    }

    async detalle(politica: string) {
        const [data] = await this.db.query(`
            SELECT CAST(p.id AS CHAR) id, p.cod, p.nombre, CAST(p.proveedor_id AS CHAR) proveedor_id,
                   CAST(p.contacto_proveedor_id AS CHAR) contacto_id, pr.nombre proveedor,
                   p.tiempo_vigencia, p.pdf_proveedor, p.contenido_articulo, p.recomendaciones,
                   p.biblioteca_files, p.pasos_solicitar_garantia, p.no_aplica_garantia
            FROM politica_garantias p JOIN proveedors pr ON pr.id=p.proveedor_id WHERE p.id=?
        `, [id(politica)]);
        if (!data) throw new NotFoundException('No se encontró la política.');
        const versiones = await this.db.query<VersionGuardada[]>("SELECT CAST(id AS CHAR) id, numero, nombre, meses, DATE_FORMAT(aplica_desde,'%Y-%m-%d') aplica_desde, estado, pdf_proveedor, contenido, articulos FROM politica_garantia_versiones WHERE politica_id=? ORDER BY numero DESC", [politica]);
        const ids = versiones.length ? json<string[]>(versiones[0].articulos) : [];
        const articulos = ids.length ? await this.db.query(
            `SELECT CAST(id AS CHAR) id, nombre_articulo nombre, modelo FROM articulos WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY nombre_articulo`, ids,
        ) : [];
        return { data, articulos, versiones: await Promise.all(versiones.map(v => this.presentar(v))) };
    }

    private async presentar<T extends { contenido: string | Bloque[] }>(version: T) {
        const contenido = json<Bloque[]>(version.contenido);
        return {
            ...version, contenido: await Promise.all(contenido.map(async bloque => ({
                ...bloque, archivos: await Promise.all(bloque.imagenes.filter(imagenValida).map(async key => ({
                    key, url: await this.spaces.generarUrlFirmada(key, 1800),
                }))),
            }))),
        };
    }

    async imagen(archivo?: Express.Multer.File) {
        const b = archivo?.buffer;
        if (!b) throw new BadRequestException('Selecciona una imagen.');
        const jpg = b.subarray(0, 3).equals(Buffer.from([255,216,255]));
        const png = b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
        const webp = b.toString('ascii',0,4) === 'RIFF' && b.toString('ascii',8,12) === 'WEBP';
        if (!jpg && !png && !webp) throw new BadRequestException('Usa una imagen JPG, PNG o WebP.');
        const key = prefijo + randomUUID() + (jpg ? '.jpg' : png ? '.png' : '.webp');
        await this.spaces.getCliente().send(new PutObjectCommand({ Bucket: this.spaces.getBucket(), Key: key, Body: b, ContentType: jpg ? 'image/jpeg' : png ? 'image/png' : 'image/webp', ACL: 'private' }));
        return { key, url: await this.spaces.generarUrlFirmada(key, 1800) };
    }

    async guardar(usuario: string, body: Record<string, unknown>, politica?: string) {
        const proveedor = id(body.proveedor_id);
        const contacto = id(body.contacto_id);
        const nombre = texto(body.nombre, 150);
        const meses = body.meses;
        const desde = texto(body.aplica_desde, 10);
        const fecha = new Date(desde);
        const publicar = body.publicar === true;
        const pdf = body.pdf_proveedor ? texto(body.pdf_proveedor, 255) : null;
        if (pdf && !/^https:\/\/[^\s]+$/.test(pdf)) throw new BadRequestException('El PDF debe ser un enlace HTTPS.');
        if (!nombre || typeof meses !== 'number' || !Number.isInteger(meses) || meses < 1 || meses > 240
            || !/^\d{4}-\d{2}-\d{2}$/.test(desde) || !Number.isFinite(+fecha) || fecha.toISOString().slice(0,10) !== desde
            || !Array.isArray(body.contenido) || body.contenido.length > 80 || !Array.isArray(body.articulos) || body.articulos.length > 100) {
            throw new BadRequestException('Revisa el nombre, plazo, fecha, artículos y condiciones.');
        }
        const contenido: Bloque[] = body.contenido.map(item => {
            if (!item || !tipos.includes(item.tipo) || !Array.isArray(item.imagenes) || item.imagenes.length > 8 || !item.imagenes.every(imagenValida)) {
                throw new BadRequestException('Revisa los bloques de la política.');
            }
            const valor = texto(item.texto, 3000);
            if (!valor) throw new BadRequestException('Completa o elimina los bloques vacíos.');
            return { tipo: item.tipo, texto: valor, imagenes: [...new Set<string>(item.imagenes)] };
        });
        const articulos = [...new Set(body.articulos.map(id))];
        if (publicar && (!contenido.length || !articulos.length)) throw new BadRequestException('Para publicar, agrega condiciones y al menos un artículo.');

        try {
            return await this.db.transaction(async manager => {
                const [c] = await manager.query('SELECT id FROM contacto_proveedors WHERE id=? AND proveedor_id=?', [contacto, proveedor]);
                if (!c) throw new BadRequestException('El contacto debe pertenecer al proveedor.');
                let politicaId = politica ? id(politica) : '';
                if (politicaId) {
                    const [p] = await manager.query('SELECT CAST(proveedor_id AS CHAR) proveedor FROM politica_garantias WHERE id=? FOR UPDATE', [politicaId]);
                    if (!p) throw new NotFoundException('No se encontró la política.');
                    if (p.proveedor !== proveedor) throw new BadRequestException('El proveedor de una política existente no se puede cambiar.');
                    await manager.query('UPDATE politica_garantias SET nombre=?, contacto_proveedor_id=?, ultima_mod=CURDATE(), updated_at=NOW() WHERE id=?', [nombre, contacto, politicaId]);
                } else {
                    const r = await manager.query(`INSERT INTO politica_garantias
                        (proveedor_id,contacto_proveedor_id,cod,nombre,ultima_mod,tiempo_vigencia,contenido_articulo,pdf_proveedor,created_at,updated_at)
                        VALUES (?,?,?,?,CURDATE(),?,'[]',?,NOW(),NOW())`,
                        [proveedor, contacto, 'PG-' + randomBytes(6).toString('hex'), nombre, meses + ' meses', pdf ?? '']);
                    politicaId = String(r.insertId);
                }
                const [ultima] = await manager.query("SELECT id, numero, estado FROM politica_garantia_versiones WHERE politica_id=? ORDER BY numero DESC LIMIT 1", [politicaId]);
                const [publicada] = await manager.query("SELECT id FROM politica_garantia_versiones WHERE politica_id=? AND estado='PUBLICADA' LIMIT 1", [politicaId]);
                if (publicar && publicada && desde < fechaHonduras().fecha) throw new BadRequestException('Una revisión no puede aplicarse retroactivamente.');
                if (publicada) {
                    const existentes = await manager.query<Array<{ id: string }>>('SELECT CAST(articulo_id AS CHAR) id FROM politica_garantia_articulos WHERE politica_id=?', [politicaId]);
                    if (existentes.some(item => !articulos.includes(item.id))) throw new ConflictException('Una política publicada conserva los artículos asignados.');
                } else {
                    await manager.query('DELETE FROM politica_garantia_articulos WHERE politica_id=?', [politicaId]);
                }
                for (const articulo of articulos) {
                    const [compra] = await manager.query(`SELECT d.id FROM cuerpo_factura_proveedors d
                        JOIN factura_proveedors f ON f.id=d.factura_proveedor_id WHERE d.articulo_id=? AND f.proveedor_id=? LIMIT 1`, [articulo, proveedor]);
                    if (!compra) throw new BadRequestException('Uno de los artículos no está registrado en compras de este proveedor.');
                    const [asignado] = await manager.query('SELECT CAST(politica_id AS CHAR) politica FROM politica_garantia_articulos WHERE proveedor_id=? AND articulo_id=?', [proveedor, articulo]);
                    if (asignado && asignado.politica !== politicaId) throw new ConflictException('El proveedor ya tiene una política para uno de los artículos.');
                    if (!asignado && publicar) await manager.query('INSERT INTO politica_garantia_articulos (proveedor_id,articulo_id,politica_id,aplica_desde) VALUES (?,?,?,?)', [proveedor, articulo, politicaId, desde]);
                }
                const campos = [nombre, meses, desde, publicar ? 'PUBLICADA' : 'BORRADOR', pdf, JSON.stringify(contenido), JSON.stringify(articulos), usuario];
                if (ultima?.estado === 'BORRADOR') {
                    await manager.query('UPDATE politica_garantia_versiones SET nombre=?,meses=?,aplica_desde=?,estado=?,pdf_proveedor=?,contenido=?,articulos=?,autor_id=? WHERE id=?', [...campos, ultima.id]);
                } else {
                    await manager.query('INSERT INTO politica_garantia_versiones (nombre,meses,aplica_desde,estado,pdf_proveedor,contenido,articulos,autor_id,politica_id,numero) VALUES (?,?,?,?,?,?,?,?,?,?)', [...campos, politicaId, Number(ultima?.numero ?? 0) + 1]);
                }
                return { id: politicaId };
            });
        } catch (error) {
            if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictException('La asignación cambió. Recarga y vuelve a intentar.');
            throw error;
        }
    }

    async venta(referencia: string, porFicha = false) {
        const ref = texto(referencia, 255);
        const filtro = porFicha
            ? 'JOIN ficha_garantias fg ON fg.venta_id=v.id AND fg.articulo_id=fc.remision_articulo_id'
            : '';
        const filas = await this.db.query(`
            SELECT CAST(fc.id AS CHAR) linea, v.cod venta, a.nombre_articulo articulo, fc.cantidad,
                   ra.serie_fabricante serie, CAST(m.factura_proveedor_id AS CHAR) factura_sugerida,
                   CAST(g.linea_id AS CHAR) constancia
            FROM facturas_contados fc JOIN ventas v ON v.id=fc.venta_id
            JOIN articulos a ON a.id=fc.articulo_id
            LEFT JOIN remision_articulos ra ON ra.id=fc.remision_articulo_id
            LEFT JOIN motocicletas m ON m.remision_articulo_id=ra.id
            LEFT JOIN venta_articulo_garantias g ON g.linea_id=fc.id
            ${filtro}
            WHERE ${porFicha ? 'fg.cod=?' : '(v.cod=? OR v.slug=?)'} ORDER BY fc.id
        `, porFicha ? [ref] : [ref, ref]);
        return { data: filas };
    }

    async facturas(linea: string, buscar?: string) {
        const termino = '%' + (typeof buscar === 'string' ? buscar.trim().slice(0, 60) : '') + '%';
        const data = await this.db.query(`
            SELECT DISTINCT CAST(f.id AS CHAR) id, f.codigo, f.num_factura, pr.nombre proveedor,
                   DATE_FORMAT(f.fecha_facturada,'%Y-%m-%d') fecha
            FROM facturas_contados fc JOIN ventas v ON v.id=fc.venta_id
            JOIN cuerpo_factura_proveedors d ON d.articulo_id=fc.articulo_id
            JOIN factura_proveedors f ON f.id=d.factura_proveedor_id
            JOIN proveedors pr ON pr.id=f.proveedor_id
            WHERE fc.id=? AND f.fecha_facturada <= DATE(COALESCE(v.created_at,fc.created_at))
              AND (f.codigo LIKE ? OR f.num_factura LIKE ? OR pr.nombre LIKE ?)
            ORDER BY fecha DESC LIMIT 30
        `, [id(linea), termino, termino, termino]);
        return { data };
    }

    async emitir(linea: string, factura: unknown, usuario: string) {
        const lineaId = id(linea);
        const facturaId = id(factura);
        await this.db.transaction(async manager => {
            const [venta] = await manager.query(`
                SELECT v.cod venta, DATE_FORMAT(COALESCE(v.created_at,fc.created_at),'%Y-%m-%d') fecha,
                       CAST(fc.articulo_id AS CHAR) articuloId, a.nombre_articulo articulo, ra.serie_fabricante serie,
                       fc.cantidad, CONCAT_WS(' ',c.nombres,c.apellidos) cliente,
                       CAST(m.factura_proveedor_id AS CHAR) facturaTrazada
                FROM facturas_contados fc JOIN ventas v ON v.id=fc.venta_id
                JOIN clientes c ON c.id=v.cliente_id JOIN articulos a ON a.id=fc.articulo_id
                LEFT JOIN remision_articulos ra ON ra.id=fc.remision_articulo_id
                LEFT JOIN motocicletas m ON m.remision_articulo_id=ra.id WHERE fc.id=? FOR UPDATE
            `, [lineaId]);
            if (!venta?.fecha) throw new NotFoundException('La línea no tiene una fecha de venta válida.');
            const [emitida] = await manager.query('SELECT linea_id FROM venta_articulo_garantias WHERE linea_id=?', [lineaId]);
            if (emitida) return;
            if (venta.facturaTrazada && venta.facturaTrazada !== facturaId) throw new BadRequestException('La factura no coincide con la unidad vendida.');
            const [version] = await manager.query(`
                SELECT pv.id, pv.meses, pr.nombre proveedor
                FROM factura_proveedors f JOIN proveedors pr ON pr.id=f.proveedor_id
                JOIN politica_garantia_articulos pa ON pa.proveedor_id=f.proveedor_id AND pa.articulo_id=?
                JOIN politica_garantia_versiones pv ON pv.politica_id=pa.politica_id
                WHERE f.id=? AND f.fecha_facturada <= ? AND pv.estado='PUBLICADA' AND pv.aplica_desde<=? AND pa.aplica_desde<=?
                  AND EXISTS (SELECT 1 FROM cuerpo_factura_proveedors d WHERE d.factura_proveedor_id=f.id AND d.articulo_id=pa.articulo_id)
                ORDER BY pv.aplica_desde DESC,pv.numero DESC LIMIT 1
            `, [venta.articuloId, facturaId, venta.fecha, venta.fecha, venta.fecha]);
            if (!version) throw new ConflictException('No hay una política publicada aplicable a esa compra y fecha de venta.');
            const { cliente, articulo, serie, cantidad } = venta;
            await manager.query(`INSERT INTO venta_articulo_garantias
                (linea_id,version_id,factura_proveedor_id,emitido_por,fecha_venta,vence,datos)
                VALUES (?,?,?,?,?,DATE_ADD(?, INTERVAL ? MONTH),?)`,
                [lineaId, version.id, facturaId, usuario, venta.fecha, venta.fecha, version.meses,
                    JSON.stringify({ cliente, articulo, serie, cantidad, venta: venta.venta, proveedor: version.proveedor })]);
        });
        return this.constancia(lineaId);
    }

    async constancia(linea: string) {
        const [row] = await this.db.query(`
            SELECT pv.nombre,pv.numero,pv.meses,pv.contenido,pv.pdf_proveedor,p.cod,
                   DATE_FORMAT(g.fecha_venta,'%Y-%m-%d') fecha_venta,DATE_FORMAT(g.vence,'%Y-%m-%d') vence,
                   g.datos,g.firmada_key,DATE_FORMAT(g.firmada_fecha,'%Y-%m-%d') firmada_fecha,c.nombre_completo contacto,c.email,c.telefono
            FROM venta_articulo_garantias g JOIN politica_garantia_versiones pv ON pv.id=g.version_id
            JOIN politica_garantias p ON p.id=pv.politica_id
            JOIN contacto_proveedors c ON c.id=p.contacto_proveedor_id WHERE g.linea_id=?
        `, [id(linea)]);
        if (!row) throw new NotFoundException('Todavía no se ha emitido la constancia de esta línea.');
        const { firmada_key, ...datos } = row;
        return { data: await this.presentar({
            ...datos, datos: json(row.datos),
            firmada_url: firmada_key ? await this.spaces.generarUrlFirmada(firmada_key, 900) : null,
        }) };
    }

    async firmada(linea: string, fecha: unknown, archivo?: Express.Multer.File) {
        const lineaId = id(linea);
        const fechaFirma = texto(fecha, 10);
        const dia = new Date(fechaFirma);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaFirma) || !Number.isFinite(+dia)
            || dia.toISOString().slice(0, 10) !== fechaFirma || fechaFirma > fechaHonduras().fecha) {
            throw new BadRequestException('Ingresa una fecha de firma válida.');
        }
        if (!archivo || archivo.buffer.toString('ascii', 0, 5) !== '%PDF-') {
            throw new BadRequestException('Adjunta la constancia firmada en PDF.');
        }
        const key = prefijo + 'firmadas/' + randomUUID() + '.pdf';
        let subido = false;
        try {
            await this.db.transaction(async manager => {
                const [registro] = await manager.query("SELECT firmada_key, DATE_FORMAT(fecha_venta,'%Y-%m-%d') fecha_venta FROM venta_articulo_garantias WHERE linea_id=? FOR UPDATE", [lineaId]);
                if (!registro) throw new NotFoundException('Emite la constancia primero.');
                if (registro.firmada_key) throw new ConflictException('La constancia ya tiene copia firmada.');
                if (fechaFirma < registro.fecha_venta) throw new BadRequestException('La firma no puede ser anterior a la venta.');
                await this.spaces.getCliente().send(new PutObjectCommand({
                    Bucket: this.spaces.getBucket(), Key: key, Body: archivo.buffer,
                    ContentType: 'application/pdf', ACL: 'private',
                }));
                subido = true;
                await manager.query('UPDATE venta_articulo_garantias SET firmada_key=?,firmada_fecha=? WHERE linea_id=?', [key, fechaFirma, lineaId]);
            });
        } catch (error) {
            if (subido) await this.spaces.getCliente().send(new DeleteObjectCommand({ Bucket: this.spaces.getBucket(), Key: key })).catch(() => undefined);
            throw error;
        }
        return this.constancia(lineaId);
    }
}
