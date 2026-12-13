import { ForbiddenException } from '@nestjs/common';
import {
  Traslado,
  Linea,
  Evidencia,
} from '../../database/entities/traslados-internos.entity.js';
import { exigir } from './inventario.js';

export type Datos = Record<string, unknown>;
export function texto(v: unknown) {
  exigir(
    v == null || (typeof v === 'string' && v.length <= 500),
    'Comentario inválido o mayor de 500 caracteres',
  );
  return v?.trim() || null;
}
export function autorizar(t: Traslado, autor: string, receptor = false) {
  if ((receptor ? t.recibe : t.conductor) !== autor)
    throw new ForbiddenException('Esta tarea pertenece a otro responsable');
}
export function columnaTablero(t: Traslado, hoy: string) {
  if (t.fase === 'guia') return t.fecha! < hoy ? 'pendientes' : 'guias';
  if (t.fase === 'cargando') return 'pendientes';
  return t.fase === 'finalizada' ? 'destino' : t.fase;
}
export function validarFoto(
  t: Traslado,
  tipo: string,
  l: Linea | undefined,
  video: boolean,
) {
  const permitidas: Record<string, string[]> = {
    guia: ['articulo', 'serie'],
    camino: ['llegada'],
    cargando: ['carga', 'tablero', 'extra'],
    destino: ['entrega'],
    finalizada: ['revision', 'selfie'],
  };
  exigir(permitidas[t.fase]?.includes(tipo), 'Evidencia fuera de etapa');
  exigir(
    Boolean(l) === ['articulo', 'serie', 'entrega', 'revision'].includes(tipo),
    'Línea de evidencia inválida',
  );
  exigir(tipo !== 'serie' || l?.remision, 'La línea no tiene serie');
  exigir(!video || tipo === 'entrega', 'Se requiere fotografía');
  if (l && t.fase !== 'guia')
    exigir(l.llevar === 1, 'Artículo dejado en origen');
}
export function avanzar(
  t: Traslado,
  ls: Linea[],
  fotos: Evidencia[],
  accion: string,
  d: Datos,
  hoy: string,
) {
  const foto = (tipo: string, l?: Linea) =>
    fotos.some(
      (f) => f.tipo === tipo && !f.video && f.linea === (l?.id ?? null),
    );
  const viajan = ls.filter((l) => l.llevar === 1);
  const l = ls.find((x) => x.id === String(d.linea));
  if (accion === 'revisar')
    exigir(!foto('selfie'), 'La recepción ya fue firmada con selfie');
  if (accion === 'decision' && t.fase === 'guia' && l) {
    exigir(
      foto('articulo', l) && (!l.remision || foto('serie', l)),
      'Falta foto del artículo o de su serie',
    );
    exigir(typeof d.llevar === 'boolean', 'Indica si viaja');
    l.motivo = texto(d.comentario);
    exigir(d.llevar || l.motivo, 'Indica por qué se deja');
    l.llevar = Number(d.llevar);
    return l;
  }
  if (accion === 'cargar' && t.fase === 'guia') {
    exigir(t.fecha! <= hoy, 'Todavía no es el día de envío');
    exigir(
      viajan.length &&
        ls.every(
          (x) =>
            x.llevar != null &&
            foto('articulo', x) &&
            (!x.remision || foto('serie', x)),
        ),
      'Revisa todas las líneas y lleva al menos una',
    );
    t.fase = 'cargando';
  } else if (accion === 'salir' && t.fase === 'cargando') {
    exigir(foto('carga') && foto('tablero'), 'Faltan fotos de carga o tablero');
    t.fase = 'camino';
  } else if (accion === 'llegar' && t.fase === 'camino') {
    exigir(foto('llegada'), 'Falta la foto al llegar');
    t.fase = 'destino';
  } else if (accion === 'entregar' && t.fase === 'destino' && l?.llevar === 1) {
    exigir(
      foto('entrega', l) &&
        d.confirmado === true &&
        typeof d.detalle === 'boolean',
      'Confirma la entrega con foto',
    );
    l.comentario = texto(d.comentario);
    exigir(!d.detalle || l.comentario, 'Describe el detalle');
    l.detalle = Number(d.detalle);
    return l;
  } else if (accion === 'finalizar' && t.fase === 'destino') {
    exigir(
      d.confirmado === true &&
        viajan.length &&
        viajan.every((x) => x.detalle != null && foto('entrega', x)),
      'Falta confirmar la entrega de cada línea',
    );
    t.fase = 'finalizada';
  } else if (
    accion === 'revisar' &&
    t.fase === 'finalizada' &&
    l?.llevar === 1
  ) {
    exigir(
      d.confirmado === true && typeof d.devolver === 'boolean',
      'Confirma la revisión',
    );
    l.revision = texto(d.comentario);
    exigir(!d.devolver || l.revision, 'Indica el motivo de devolución');
    l.devolver = Number(d.devolver);
    return l;
  } else if (accion === 'cerrar' && t.fase === 'finalizada') {
    exigir(
      d.confirmado === true &&
        viajan.length &&
        viajan.every((x) => x.devolver != null) &&
        foto('selfie'),
      'Revisa todas las líneas y confirma con selfie',
    );
    t.fase = 'cerrada';
  } else exigir(false, 'La acción no corresponde a la etapa actual');
}
export function retorno(t: Traslado, autor: string, hoy: string) {
  return {
    origen: t.destino,
    destino: t.origen,
    envia: t.recibe,
    recibe: t.envia,
    conductor: t.conductor,
    fecha: hoy,
    fase: 'guia',
    retorno_de: t.id,
    creador: autor,
  };
}
