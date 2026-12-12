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

export async function queryPageWithTotal<Item extends { id: string }>({ filteredFrom, pageSql, orderBy, values }: {
  filteredFrom: string;
  pageSql: string;
  orderBy: string;
  values: unknown[];
}) {
  // The count and rows share a statement snapshot. The left join retains the count on an empty page.
  const { rows } = await db.query<{ total_count: number } & (Item | { id: null })>(`
    SELECT counted.total_count, listed.*
    FROM (SELECT count(*)::int AS total_count FROM ${filteredFrom}) counted
    LEFT JOIN (${pageSql}) listed ON true
    ORDER BY ${orderBy}`, values);
  const total = rows[0].total_count;
  const items: Item[] = [];
  for (const row of rows) {
    if (row.id === null) continue;
    const item: Item & { total_count?: number } = row;
    delete item.total_count;
    items.push(item);
  }
  return { items, total };
}
