import 'server-only';
import type { PoolClient } from 'pg';
import { db } from './db';

export async function withPhotoUploadLock<T>(attemptId: string, change: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  let releaseError: Error | undefined;
  try {
    await client.query('BEGIN');
    // The subsequent write gets a fresh snapshot after any competing write commits.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 526105))', [attemptId]);
    const result = await change(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { releaseError = new Error('Could not roll back photo upload transaction.'); });
    throw error;
  } finally { client.release(releaseError); }
}
