// Ejecutar una vez antes de actualizar la API en instalaciones existentes.
import db from '../../database/data-source.js';

async function instalar() {
  await db.initialize();
  try {
    const campos = await db.query(
      "SHOW COLUMNS FROM traslados_internos LIKE 'motivo'",
    );
    if (!campos.length) {
      await db.query(
        'ALTER TABLE traslados_internos ADD COLUMN motivo VARCHAR(500) NULL',
      );
    }
    const [catalogo] = await db.query(
      "SELECT COUNT(*) total FROM motivo_traslados WHERE TRIM(motivo) <> ''",
    );
    console.log('Motivos disponibles:', catalogo.total);
    const relacion = await db.query(
      "SHOW COLUMNS FROM traslados_internos WHERE Field='motivo_traslado_id'",
    );
    if (!relacion.length) {
      await db.query(
        'ALTER TABLE traslados_internos ADD COLUMN motivo_traslado_id BIGINT UNSIGNED NULL, ADD FOREIGN KEY (motivo_traslado_id) REFERENCES motivo_traslados(id)',
      );
    }
    console.log('Catálogo vinculado a traslados_internos');
  } finally {
    await db.destroy();
  }
}
instalar().catch(() => {
  console.error('No se pudo verificar la columna motivo');
  process.exitCode = 1;
});
