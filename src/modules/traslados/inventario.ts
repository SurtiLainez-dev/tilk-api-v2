import { BadRequestException, ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  Linea,
  Traslado,
} from '../../database/entities/traslados-internos.entity.js';

export function exigir(valor: unknown, mensaje: string): asserts valor {
  if (!valor) throw new BadRequestException(mensaje);
}
export function clave(v: unknown) {
  exigir(
    (typeof v === 'number' || typeof v === 'string') &&
      /^[1-9]\d{0,18}$/.test(String(v)),
    'Identificador inválido',
  );
  return String(v);
}
export function columna(estado: number) {
  const campo = ['', 'stock_actual', 'stock_consignado', 'stock_reingreso'][
    estado
  ];
  exigir(campo, 'Estado de inventario inválido');
  return campo;
}
export async function comprobarSerie(
  m: EntityManager,
  l: Linea,
  sucursal: string,
  entrada = false,
) {
  if (!l.remision) return;
  const [r] = await m.query(
    'SELECT * FROM remision_articulos WHERE id=? AND articulo_id=? AND sucursal_id=? FOR UPDATE',
    [l.remision, l.articulo, sucursal],
  );
  exigir(
    r && Number(r.estado_articulo_id) === l.estado && l.cantidad === 1,
    'La serie no está disponible en origen o cambió de estado',
  );
  const serie = [r.serie_sistema, r.serie_fabricante]
    .filter(Boolean)
    .join(' / ');
  exigir(!l.serie || l.serie === serie, 'La serie cambió desde la creación');
  l.serie = serie;
  const [viaje] = await m.query(
    'SELECT id FROM traslado_lineas WHERE en_transito=? FOR UPDATE',
    [l.remision],
  );
  exigir(
    viaje
      ? String(viaje.id) === l.id && (entrada || l.en_transito === l.remision)
      : !entrada,
    'La serie no corresponde al tránsito esperado',
  );
}

export async function mover(
  m: EntityManager,
  t: Traslado,
  lineas: Linea[],
  autor: string,
  entrada: boolean,
) {
  const sucursal = entrada ? t.destino : t.origen;
  for (const l of lineas) {
    const campo = columna(l.estado);
    // Serializa también la creación del primer saldo de un artículo en destino.
    await m.query('SELECT id FROM articulos WHERE id=? FOR UPDATE', [
      l.articulo,
    ]);
    let filas = await m.query(
      'SELECT * FROM stock_articulos WHERE sucursal_id=? AND articulo_id=? FOR UPDATE',
      [sucursal, l.articulo],
    );
    if (entrada && !filas.length) {
      const alta = await m.query(
        'INSERT INTO stock_articulos (sucursal_id,articulo_id,stock_actual,stock_consignado,stock_reingreso,stock_facturado,created_at,updated_at) VALUES (?,?,0,0,0,0,NOW(),NOW())',
        [sucursal, l.articulo],
      );
      filas = [{ id: alta.insertId, [campo]: 0 }];
    }
    if (filas.length !== 1)
      throw new ConflictException(
        'Saldo inexistente o duplicado para el artículo ' + l.articulo,
      );
    const anterior = Number(filas[0][campo]);
    const posterior = anterior + (entrada ? 1 : -1) * l.cantidad;
    exigir(posterior >= 0, 'Stock insuficiente para el artículo ' + l.articulo);
    await comprobarSerie(m, l, t.origen, entrada);
    if (!entrada && !l.remision) {
      const [r] = await m.query(
        `SELECT COUNT(*) n FROM remision_articulos r WHERE articulo_id=? AND sucursal_id=? AND estado_articulo_id=?
 AND NOT EXISTS (SELECT 1 FROM traslado_lineas x WHERE x.en_transito=r.id)`,
        [l.articulo, sucursal, l.estado],
      );
      exigir(
        posterior >= Number(r.n),
        'Hay unidades que requieren serie. Revisa la cantidad sin serie.',
      );
    }
    await m.query(
      'UPDATE stock_articulos SET ' + campo + '=?,updated_at=NOW() WHERE id=?',
      [posterior, filas[0].id],
    );
    if (l.remision) {
      if (entrada)
        await m.query(
          'UPDATE remision_articulos SET sucursal_id=?,updated_at=NOW() WHERE id=?',
          [sucursal, l.remision],
        );
      await m.update(Linea, l.id, { en_transito: entrada ? null : l.remision });
    }
    await m.query(
      `INSERT INTO kardex_articulos (referencia,articulo_id,remision_articulo_id,movimiento,concepto,documento_tipo,documento_id,documento_cod,sucursal_id,sucursal_destino_id,cantidad,stock_anterior,stock_posterior,user_id,observacion,fecha_movimiento,created_at,updated_at)
 VALUES (?,?,?,?,'TRASLADO','TRASLADO_INTERNO',?,?,?,?,?,?,?,?,?,NOW(),NOW(),NOW())`,
      [
        'TI-' + t.id,
        l.articulo,
        l.remision,
        entrada ? 'ENTRADA' : 'SALIDA',
        t.id,
        'GR-' + t.id,
        sucursal,
        entrada ? t.origen : t.destino,
        l.cantidad,
        anterior,
        posterior,
        autor,
        campo,
      ],
    );
  }
}
