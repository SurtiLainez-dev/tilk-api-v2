import mysql, { type Pool, type PoolConnection, type PoolOptions } from 'mysql2';

// El driver interpreta fechas con este offset. MySQL usa el mismo para
// NOW(), valores por defecto y conversiones de columnas TIMESTAMP.
export const ZONA_MYSQL_HONDURAS = '-06:00';

export const mysqlHonduras: Omit<typeof mysql, 'createPool'> & { createPool(options: PoolOptions): Pool } = {
    ...mysql,
    createPool(options: PoolOptions): Pool {
        const pool = mysql.createPool(options);
        const obtenerConexion = pool.getConnection.bind(pool);
        const configuradas = new WeakSet<PoolConnection>();

        pool.getConnection = (callback) => {
            obtenerConexion((error, conexion) => {
                if (error) return callback(error, conexion);
                if (configuradas.has(conexion)) return callback(null, conexion);

                conexion.query('SET SESSION time_zone = ?', [ZONA_MYSQL_HONDURAS], (errorZona) => {
                    if (errorZona) {
                        conexion.destroy();
                        return callback(errorZona, conexion);
                    }
                    configuradas.add(conexion);
                    callback(null, conexion);
                });
            });
        };

        return pool;
    },
};
