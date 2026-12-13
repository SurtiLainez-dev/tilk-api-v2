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
    console.log('Motivo disponible en traslados_internos');
  } finally {
    await db.destroy();
  }
}
instalar().catch(() => {
  console.error('No se pudo verificar la columna motivo');
  process.exitCode = 1;
});
