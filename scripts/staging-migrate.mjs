import pg from 'pg';
import { applyMigrations } from './migrations.mjs';
import { stagingDatabase } from './staging-config.mjs';

const client = new pg.Client(stagingDatabase());
try {
  await client.connect();
  await applyMigrations(client);
  console.log('Staging database migrations are up to date.');
} finally {
  await client.end();
}
