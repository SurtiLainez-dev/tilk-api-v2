import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';

const tablas = `FROM remision_articulos ra
    JOIN articulos a ON a.id=ra.articulo_id
    LEFT JOIN marcas m ON m.id=a.marca_id
    LEFT JOIN estado_articulos ea ON ea.id=ra.estado_articulo_id
    LEFT JOIN sucursals s ON s.id=ra.sucursal_id`;

const columnas = `CAST(ra.id AS CHAR) id, a.nombre_articulo articulo, a.codigo_sistema codigo,
    a.modelo, m.nombre marca, ra.serie_sistema, ra.serie_fabricante, ra.color,
    ea.nombre estado, s.nombre sucursal, (ra.estado_articulo_id=5) vendido,
    (a.is_motocicleta=1 OR EXISTS(SELECT 1 FROM motocicletas mo WHERE mo.remision_articulo_id=ra.id)) es_motocicleta,
    (SELECT mo.chasis FROM motocicletas mo WHERE mo.remision_articulo_id=ra.id ORDER BY mo.id LIMIT 1) moto_chasis,
    DATE_FORMAT(ra.created_at,'%d/%m/%Y %H:%i') creado`;

function id(valor: unknown): string {
    if (typeof valor !== 'string' || !/^[1-9]\d{0,19}$/.test(valor)) throw new BadRequestException('Identificador inválido.');
    return valor;
}

@Injectable()
export class SeriesFacturacionService {
    constructor(private readonly db: DataSource) {}

    async listar(filtros: Record<string, unknown>) {
        const pagina = Number(filtros.pagina ?? 1);
        const limite = Number(filtros.limite ?? 20);
        const offset = (pagina - 1) * limite;
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(pagina) || pagina < 1 || ![10, 20, 50].includes(limite)) {
            throw new BadRequestException('Paginación inválida.');
        }
        const condiciones: string[] = [];
        const valores: string[] = [];
        for (const [clave, columna] of Object.entries({ sucursal: 'ra.sucursal_id', estado: 'ra.estado_articulo_id', marca: 'a.marca_id' })) {
            if (filtros[clave] !== undefined && filtros[clave] !== '') {
                condiciones.push(`${columna}=?`);
                valores.push(id(filtros[clave]));
            }
        }
        const busqueda = typeof filtros.buscar === 'string' ? filtros.buscar.trim().slice(0, 150) : '';
        if (busqueda) {
            const patron = '%' + busqueda.replace(/[!%_]/g, caracter => '!' + caracter) + '%';
            const campos = ['ra.serie_fabricante', 'ra.serie_sistema', 'a.nombre_articulo', 'm.nombre', 'a.codigo_sistema', 'a.modelo', 'mo.chasis', 'mo.motor', 'mo.placa'];
            const comparar = (campo: string) => `${campo} LIKE ? ESCAPE '!'`;
            condiciones.push(`(${campos.slice(0, 6).map(comparar).join(' OR ')} OR EXISTS (
                SELECT 1 FROM motocicletas mo WHERE mo.remision_articulo_id=ra.id AND (${campos.slice(6).map(comparar).join(' OR ')}
            )))`);
            valores.push(...campos.map(() => patron));
        }
        const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
        const [[conteo], data] = await Promise.all([
            this.db.query(`SELECT COUNT(*) total ${tablas} ${where}`, valores),
            this.db.query(`SELECT ${columnas} ${tablas} ${where}
                ORDER BY ra.id DESC LIMIT ? OFFSET ?`, [...valores, limite, offset]),
        ]);
        return { data, total: Number(conteo.total), pagina, limite };
    }

    async filtros() {
        const [sucursales, estados, marcas] = await Promise.all([
            this.db.query('SELECT CAST(s.id AS CHAR) id,s.nombre FROM sucursals s WHERE EXISTS (SELECT 1 FROM remision_articulos ra WHERE ra.sucursal_id=s.id) ORDER BY s.nombre'),
            this.db.query('SELECT CAST(id AS CHAR) id,nombre FROM estado_articulos ORDER BY nombre'),
            this.db.query('SELECT CAST(m.id AS CHAR) id,m.nombre FROM marcas m WHERE EXISTS (SELECT 1 FROM articulos a JOIN remision_articulos ra ON ra.articulo_id=a.id WHERE a.marca_id=m.id) ORDER BY m.nombre'),
        ]);
        return { sucursales, estados, marcas };
    }

    async detalle(remision: string) {
        const remisionId = id(remision);
        const [articulo] = await this.db.query(`SELECT ${columnas}, ra.precio_inicial, ra.precio_actual,
            DATE_FORMAT(ra.updated_at,'%d/%m/%Y %H:%i') actualizado ${tablas} WHERE ra.id=?`, [remisionId]);
        if (!articulo) throw new NotFoundException('No se encontró el artículo con serie.');
        const [motocicletas, ventas] = await Promise.all([
            this.db.query(`SELECT CAST(id AS CHAR) id, placa, motor, chasis, cilindraje, anio, color
                FROM motocicletas WHERE remision_articulo_id=? ORDER BY id`, [remisionId]),
            this.db.query(`SELECT CAST(v.id AS CHAR) id, v.cod codigo, v.slug, s.nombre sucursal,
                DATE_FORMAT(v.created_at,'%d/%m/%Y %H:%i') fecha
                FROM (
                    SELECT venta_id FROM facturas_contados WHERE remision_articulo_id=?
                    UNION
                    SELECT venta_id FROM contratos_clientes WHERE remision_articulo_id=?
                ) historial JOIN ventas v ON v.id=historial.venta_id
                LEFT JOIN sucursals s ON s.id=v.sucursal_id ORDER BY v.created_at DESC, v.id DESC`, [remisionId, remisionId]),
        ]);
        return { articulo, motocicletas, ventas };
    }

    async corregir(remision: string, serie: unknown, anterior: unknown) {
        const remisionId = id(remision);
        if (typeof serie !== 'string' || !serie.trim() || serie.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(serie)
            || (anterior !== null && (typeof anterior !== 'string' || anterior.length > 100))) {
            throw new BadRequestException('Ingresa una serie de fabricante válida de hasta 100 caracteres.');
        }
        const nuevaSerie = serie.trim();
        await this.db.transaction(async manager => {
            const [fila] = await manager.query('SELECT serie_fabricante FROM remision_articulos WHERE id=? FOR UPDATE', [remisionId]);
            if (!fila) throw new NotFoundException('No se encontró el artículo con serie.');
            if (fila.serie_fabricante === nuevaSerie) return;
            if (fila.serie_fabricante !== anterior) throw new ConflictException('La serie cambió mientras la editabas. Vuelve a abrir el artículo.');
            await manager.query('UPDATE remision_articulos SET serie_fabricante=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [nuevaSerie, remisionId]);
        });
        return { serie_fabricante: nuevaSerie };
    }
}
