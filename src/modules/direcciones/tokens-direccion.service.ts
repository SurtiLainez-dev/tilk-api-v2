import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

interface TokenDireccion {
  id: string;
  dir_id: string;
  expires_at: string | null;
  usado: number;
  vencido: number;
}

@Injectable()
export class TokensDireccionService {
  constructor(private readonly db: DataSource) {}

  async validar(token: string) {
    const fila = await this.buscar(this.db.manager, token);
    const dirId = Number(fila.dir_id);
    return {
      ok: true,
      dir_id: Number.isSafeInteger(dirId) ? dirId : fila.dir_id,
      expires_at: fila.expires_at,
    };
  }

  async capturar(token: string, lat: unknown, lng: unknown) {
    const latitud = this.coordenada(lat, 90, 'lat');
    const longitud = this.coordenada(lng, 180, 'lng');

    await this.db.transaction(async manager => {
      const fila = await this.buscar(manager, token, true);
      const [direccion] = await manager.query(
        'SELECT id FROM direccion_clientes WHERE id = ? FOR UPDATE', [fila.dir_id],
      );
      if (!direccion) this.error(HttpStatus.NOT_FOUND, 'La dirección del enlace no está disponible');

      await manager.query(
        'UPDATE direccion_clientes SET lat = ?, lon = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [latitud, longitud, fila.dir_id],
      );
      await manager.query(
        'UPDATE tokens_dirs SET used_at = 1, lat = ?, lon = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [latitud, longitud, fila.id],
      );
    });

    return { ok: true, msg: 'Ubicación guardada' };
  }

  private async buscar(manager: EntityManager, token: string, bloquear = false): Promise<TokenDireccion> {
    if (!/^[A-Za-z0-9]{30}$/.test(token)) this.error(HttpStatus.NOT_FOUND, 'Token inválido');

    // Laravel guarda expires_at como DATETIME en hora de Honduras.
    const [fila] = await manager.query<TokenDireccion[]>(
      `SELECT CAST(id AS CHAR) id, CAST(dir_id AS CHAR) dir_id,
              DATE_FORMAT(expires_at, '%Y-%m-%d %H:%i:%s') expires_at,
              (used_at = 1) usado,
              (expires_at < UTC_TIMESTAMP() - INTERVAL 6 HOUR) vencido
       FROM tokens_dirs WHERE token = ? AND BINARY token = BINARY ?
       LIMIT 1 ${bloquear ? 'FOR UPDATE' : ''}`,
      [token, token],
    );
    if (!fila) this.error(HttpStatus.NOT_FOUND, 'Token inválido');
    if (Number(fila.usado) === 1) this.error(HttpStatus.CONFLICT, 'Token ya fue utilizado');
    if (Number(fila.vencido) === 1) this.error(HttpStatus.GONE, 'Token vencido');
    return fila;
  }

  private coordenada(valor: unknown, maximo: number, campo: string): number {
    const numero = typeof valor === 'number' ? valor
      : typeof valor === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(valor.trim())
        ? Number(valor) : NaN;
    if (!Number.isFinite(numero) || Math.abs(numero) > maximo) {
      this.error(HttpStatus.UNPROCESSABLE_ENTITY, `La coordenada ${campo} debe estar entre -${maximo} y ${maximo}`);
    }
    return numero;
  }

  private error(status: HttpStatus, msg: string): never {
    throw new HttpException({ ok: false, msg }, status);
  }
}
