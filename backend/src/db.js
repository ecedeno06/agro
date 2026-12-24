import pg from 'pg';
import { revisarSentencia } from './security/cache-sesiones.js';
import dotenv from 'dotenv';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Si existe backend/.env.local (base de datos local para probar ramas), sus
// valores mandan: dotenv no pisa variables ya cargadas.
dotenv.config({ path: path.resolve(__dirname, '../.env.local'), quiet: true });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { Pool } = pg;

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME || process.env.DB_DATABASE || 'postgres',
  password: process.env.DB_PASSWORD,
  port: parseInt(process.env.DB_PORT || '5432'),
  // Rendimiento: conexiones reutilizadas y vivas (evita reconectar en cada petición)
  max: parseInt(process.env.DB_POOL_MAX || '15'),
  idleTimeoutMillis: 60000,
  connectionTimeoutMillis: 15000,
  keepAlive: true,
});

// Si alguna sentencia modifica la tabla de sesiones, se vacía el caché de sesiones
export const query = (text, params) => {
  revisarSentencia(text);
  return pool.query(text, params);
};

/**
 * Ejecuta un bloque de sentencias dentro de una única transacción.
 *
 * Importante: `query()` toma una conexión distinta del pool en cada llamada, por lo
 * que hacer BEGIN/COMMIT con `query()` no garantiza atomicidad. Este helper reserva
 * un cliente dedicado y hace COMMIT o ROLLBACK automáticamente.
 *
 * Uso:
 *   const usuario = await withTransaction(async (tx) => {
 *     const r = await tx('INSERT ... RETURNING *', [...]);
 *     await tx('INSERT ...', [...]);
 *     return r.rows[0];
 *   });
 *
 * @param {(tx: (text: string, params?: any[]) => Promise<import('pg').QueryResult>) => Promise<any>} callback
 */
export const withTransaction = async (callback) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tx = (text, params) => { revisarSentencia(text); return client.query(text, params); };
    const resultado = await callback(tx);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error al hacer ROLLBACK:', rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
};

export default pool;
