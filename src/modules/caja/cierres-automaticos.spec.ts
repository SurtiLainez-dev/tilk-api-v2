import { it, expect, vi } from 'vitest';
import {
  fechasVencidas,
  CierresAutomaticosService,
} from './cierres-automaticos.service.js';
import { CajaCierresService } from './caja-cierres.service.js';

it('aplica el corte en Honduras y conserva cinco días tras medianoche', () => {
  const dias = (utc: string) =>
    fechasVencidas(new Date('2026-12-14T' + utc + 'Z'), '23:55:00');
  expect(dias('05:54:59')[0]).toBe('2026-12-12');
  expect(dias('05:55:00')).toEqual([
    '2026-12-13',
    '2026-12-12',
    '2026-12-11',
    '2026-12-10',
    '2026-12-09',
  ]);
  expect(dias('06:00:00')).toEqual(dias('05:55:00'));
});
it('omite duplicados y detiene el cierre ante efectivo neto', async () => {
  const calcular = vi
    .fn()
    .mockResolvedValue({ total: 1, ingreso: 1, egreso: 0, efectivo: 1 });
  const servicio = new CajaCierresService({} as never, { calcular } as never);
  const query = vi
    .fn()
    .mockResolvedValueOnce([{ user_id: 277 }])
    .mockResolvedValueOnce([{ id: 2 }]);
  const cerrar = () =>
    servicio.registrarAutomatico({ query } as never, '46', '2026-01-01');
  expect(await cerrar()).toBeNull();
  expect(calcular).not.toHaveBeenCalled();
  query
    .mockResolvedValueOnce([{ user_id: 277 }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([]);
  await expect(cerrar()).rejects.toThrow(/efectivo neto/);
  expect(query).toHaveBeenCalledTimes(5);
});
it('un fallo se reintenta sin bloquear la fecha siguiente', async () => {
  const query = vi.fn();
  const servicio = new CierresAutomaticosService(
    { query } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const trabajo = {
    caja_id: '46',
    dia: '2026-01-01',
    intentos: 1,
    cierre_id: null,
  };
  vi.spyOn(servicio as any, 'reservar')
    .mockResolvedValueOnce(trabajo)
    .mockResolvedValueOnce({ ...trabajo, dia: '2026-01-02' })
    .mockResolvedValue(undefined);
  const cerrar = vi
    .spyOn(servicio as any, 'cerrar')
    .mockRejectedValueOnce(Error('prueba'))
    .mockResolvedValue(undefined);
  await servicio.procesar();
  expect(cerrar).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[0][1]).toEqual([
    'pendiente',
    'prueba',
    30,
    '46',
    '2026-01-01',
    1,
  ]);
});
