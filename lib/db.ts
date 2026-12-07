import 'server-only';
import pg from 'pg';
import { dbConfig } from '../scripts/local-db-config.mjs';
import { stagingDatabase } from '../scripts/staging-config.mjs';
const globalDb = globalThis as typeof globalThis & { cataloguePool?: pg.Pool };
function createPool() {
  const config = process.env.STAGING_MODE === '1' ? stagingDatabase() : dbConfig;
  const pool = new pg.Pool({ ...config, max: 5 });
  pool.on('error', () => console.error('An idle PostgreSQL connection closed unexpectedly.'));
  return pool;
}
export const db = globalDb.cataloguePool ?? createPool();
if (process.env.NODE_ENV !== 'production') globalDb.cataloguePool = db;
