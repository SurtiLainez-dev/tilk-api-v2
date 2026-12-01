import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Ciudades, Colonias, Departamentos, Municipios } from '../../database/entities/index.js';
import { AltaDto, AltaLocalidadDto, PinDto } from './direcciones.dto.js';

@Injectable()
export class DireccionesService {
  constructor(private readonly db: DataSource) {}

  async catalogo() {
    const [departamentos, municipios, localidades, colonias] = await Promise.all([
      this.db.getRepository(Departamentos).find({ select: { id: true, nombre: true }, order: { nombre: 'ASC' } }),
      this.db.getRepository(Municipios).find({
        select: { id: true, nombre: true, departamento_id: true, latitud: true, longitud: true },
        order: { nombre: 'ASC' },
      }),
      this.db.getRepository(Ciudades).find({ select: { id: true, nombres: true, tipo: true, municipio_id: true, lat: true, lon: true }, order: { nombres: 'ASC' } }),
      this.db.getRepository(Colonias).find({ select: { id: true, nombre: true, ciudade_id: true, lat: true, lon: true }, order: { nombre: 'ASC' } }),
    ]);
    return { departamentos, municipios, localidades, colonias };
  }

  crearLocalidad(dto: AltaLocalidadDto) {
    return this.db.transaction(async manager => {
      const municipio = await manager.findOne(Municipios, {
        where: { id: dto.padreId }, lock: { mode: 'pessimistic_write' },
      });
      if (!municipio) throw new NotFoundException('El municipio ya no está disponible.');
      const campos = { nombres: dto.nombre, municipio_id: dto.padreId, tipo: dto.tipo };
      if (await manager.existsBy(Ciudades, campos)) {
        throw new ConflictException('Ya existe una localidad con ese nombre y tipo en el municipio.');
      }
      return manager.save(Ciudades, { ...campos, ...this.coordenadas(dto), created_at: new Date() });
    });
  }

  crearColonia(dto: AltaDto) {
    return this.db.transaction(async manager => {
      const localidad = await manager.findOne(Ciudades, {
        where: { id: dto.padreId }, lock: { mode: 'pessimistic_write' },
      });
      if (!localidad) throw new NotFoundException('La localidad ya no está disponible.');
      const campos = { nombre: dto.nombre, ciudade_id: dto.padreId };
      if (await manager.existsBy(Colonias, campos)) {
        throw new ConflictException('Ya existe una colonia con ese nombre en la localidad.');
      }
      return manager.save(Colonias, { ...campos, ...this.coordenadas(dto), created_at: new Date() });
    });
  }

  async guardarPin(tipo: 'localidades' | 'colonias', id: string, dto: PinDto) {
    const entidad = tipo === 'localidades' ? Ciudades : Colonias;
    const datos = this.coordenadas(dto);
    const result = await this.db.createQueryBuilder().update(entidad)
      .set(datos).where({ id }).execute();
    if (!result.affected) throw new NotFoundException('El registro ya no está disponible.');
    return datos;
  }

  private coordenadas(dto: { lat?: number; lon?: number }) {
    return {
      lat: dto.lat?.toFixed(7) ?? null,
      lon: dto.lon?.toFixed(7) ?? null,
      updated_at: new Date(),
    };
  }
}
