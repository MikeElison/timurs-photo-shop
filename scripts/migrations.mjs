import { readFile, readdir } from 'node:fs/promises';

export async function applyMigrations(client) {
  const folder = new URL('../db/migrations/', import.meta.url);
  const files = (await readdir(folder)).filter(file => /^\d+_.*\.sql$/.test(file)).sort();
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(731982)');
    await client.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)');
    for (const file of files) {
      const name = file.slice(0, -4);
      if (!(await client.query('SELECT 1 FROM migrations WHERE name = $1', [name])).rowCount) {
        await client.query(await readFile(new URL(file, folder), 'utf8'));
        await client.query('INSERT INTO migrations(name) VALUES($1)', [name]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
