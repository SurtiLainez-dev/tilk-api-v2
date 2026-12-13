import { describe, it, expect } from 'vitest';
import type { EntityManager } from 'typeorm';
import type {
  Traslado,
  Linea,
  Evidencia,
} from '../../database/entities/traslados-internos.entity.js';
import {
  avanzar,
  autorizar,
  columnaTablero,
  retorno,
  validarFoto,
} from './flujo.js';
import { columna, mover } from './inventario.js';
const hoy = '2026-12-13';
function caso() {
  const t = {
    id: '6',
    fase: 'guia',
    fecha: hoy,
    origen: '1',
    destino: '2',
    envia: '3',
    conductor: '4',
    recibe: '5',
  } as Traslado;
  const l = {
    id: '7',
    articulo: '8',
    remision: '9',
    estado: 3,
    cantidad: 1,
  } as Linea;
  const otra = { id: '10', articulo: '11', estado: 1, cantidad: 3 } as Linea;
  const fotos: Evidencia[] = [];
  function foto(tipo: string, linea: Linea | null = null, video = 0) {
    fotos.push({ tipo, linea: linea?.id ?? null, video } as Evidencia);
  }
  function paso(a: string, d = {}) {
    return avanzar(t, [l, otra], fotos, a, d, hoy);
  }
  return { t, l, otra, paso, foto };
}
describe('Traslados internos', () => {
  it('distingue guías de hoy, vencidas y futuras', () => {
    const { t, paso } = caso();
    expect(columnaTablero(t, hoy)).toBe('guias');
    expect(columnaTablero(t, '2026-12-14')).toBe('pendientes');
    t.fecha = '2026-12-14';
    expect(() => paso('cargar')).toThrow(/día/);
  });
  it('separa al conductor del receptor y rechaza evidencia fuera de etapa', () => {
    const { t, l } = caso();
    expect(() => autorizar(t, '5')).toThrow();
    expect(() => autorizar(t, '4', true)).toThrow();
    expect(() => validarFoto(t, 'selfie', undefined, false)).toThrow();
    expect(() => validarFoto(t, 'serie', l, true)).toThrow();
  });
  it('requiere todas las decisiones, fotos, motivos, revisión y selfie y evita doble cierre', () => {
    const { t, l, otra, paso, foto } = caso();
    const lleva = { linea: l.id, llevar: true },
      deja = { linea: otra.id, llevar: false };
    foto('articulo', l);
    expect(() => paso('decision', lleva)).toThrow();
    foto('serie', l);
    paso('decision', lleva);
    expect(() => paso('cargar')).toThrow();
    foto('articulo', otra);
    expect(() => paso('decision', deja)).toThrow();
    paso('decision', { ...deja, comentario: 'No cabe' });
    paso('cargar');
    expect(columnaTablero(t, hoy)).toBe('pendientes');
    foto('carga');
    expect(() => paso('salir')).toThrow();
    foto('tablero');
    paso('salir');
    expect(() => paso('salir')).toThrow();
    expect(() => paso('llegar')).toThrow();
    foto('llegada');
    paso('llegar');
    const entrega = {
      linea: l.id,
      confirmado: true,
      detalle: true,
      comentario: 'Rayón',
    };
    foto('entrega', l, 1);
    expect(() => paso('entregar', entrega)).toThrow();
    foto('entrega', l);
    paso('entregar', entrega);
    paso('finalizar', { confirmado: true });
    expect(columnaTablero(t, hoy)).toBe('destino');
    const revision = { linea: l.id, confirmado: true, devolver: true };
    expect(() => paso('revisar', revision)).toThrow();
    paso('revisar', { ...revision, comentario: 'Daño' });
    expect(() => paso('cerrar', { confirmado: true })).toThrow();
    foto('selfie');
    paso('cerrar', { confirmado: true });
    expect(() => paso('cerrar', { confirmado: true })).toThrow();
    expect(retorno(t, '5', hoy)).toMatchObject({
      retorno_de: '6',
      origen: '2',
      destino: '1',
      envia: '5',
      recibe: '3',
      conductor: '4',
      fase: 'guia',
    });
  });
  it.each([1, 2, 3])(
    'mueve solo el saldo %i y cambia la serie únicamente al cierre',
    async (estado) => {
      const { t, l } = caso();
      l.estado = estado;
      const campo = ['', 'stock_actual', 'stock_consignado', 'stock_reingreso'][
        estado
      ];
      expect(columna(estado)).toBe(campo);
      let transit: string | null = null;
      const saldos: number[] = [],
        kardex: string[] = [],
        destinos: string[] = [];
      const m = {
        async query(sql: string, args: any[]) {
          if (sql.startsWith('SELECT * FROM stock'))
            return [{ id: '1', [campo]: 2 }];
          if (sql.startsWith('SELECT * FROM remision'))
            return [{ estado_articulo_id: estado, serie_sistema: 'S' }];
          if (sql.startsWith('SELECT id FROM traslado'))
            return transit ? [{ id: l.id }] : [];
          if (sql.startsWith('UPDATE stock')) {
            expect(sql).toContain(campo);
            saldos.push(args[0]);
          }
          if (sql.startsWith('UPDATE remision')) destinos.push(args[0]);
          if (sql.startsWith('INSERT INTO kardex')) {
            expect(sql.match(/\?/g)?.length).toBe(args.length);
            kardex.push(args[3]);
          }
        },
        async update(_: unknown, id: string, v: any) {
          transit = v.en_transito;
        },
      } as unknown as EntityManager;
      await mover(m, t, [l], '4', false);
      expect(destinos).toEqual([]);
      await expect(mover(m, t, [l], '4', false)).rejects.toThrow();
      await mover(m, t, [l], '5', true);
      expect(destinos).toEqual(['2']);
      expect(saldos).toEqual([1, 3]);
      expect(kardex).toEqual(['SALIDA', 'ENTRADA']);
    },
  );
});
