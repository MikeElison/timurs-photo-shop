import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { db } from './db';
import type { StorageLocation } from './object-storage';
import { planPermanentPhotoRemoval } from './photo-storage';
import { previewWidths } from './responsive-previews';

type DeletionPhoto = {
  id: string; title: string; published: boolean; revision: number; storage: StorageLocation;
  width: number; height: number; responsive_preview: boolean; deletion_requested_at: Date | null;
  sold: boolean; unresolved: boolean;
};

// The payment worker only records this combination after checking a matching,
// expired and unpaid Stripe session. A missing or uncertain session still blocks deletion.
const verifiedExpired = `status='expired' AND stripe_session_id IS NOT NULL AND payment_checked_at IS NOT NULL
  AND payment_issue IS NULL AND paid_at IS NULL`;

export async function deletionPhoto(id: string, connection: Pool | PoolClient = db) {
  const result = await connection.query<DeletionPhoto>(`SELECT id,title,published,revision,storage,width,height,responsive_preview,deletion_requested_at,
    EXISTS(SELECT 1 FROM orders WHERE photo_id=p.id AND (status='paid' OR paid_at IS NOT NULL)) AS sold,
    EXISTS(SELECT 1 FROM orders WHERE photo_id=p.id AND NOT (${verifiedExpired})) AS unresolved
    FROM photos p WHERE id=$1 AND (retired_at IS NULL OR deletion_requested_at IS NOT NULL)`, [id]);
  return result.rows[0];
}

export async function pendingPhotoDeletions() {
  return (await db.query<{ id: string; title: string }>(`SELECT id,title FROM photos WHERE deletion_requested_at IS NOT NULL
    ORDER BY deletion_requested_at,id LIMIT 25`)).rows;
}

async function claimDeletion(id: string, revision: number) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Take the same photo lock that checkout and payment fulfilment use before
    // querying orders, so a concurrent checkout must become visible here or fail.
    await client.query('SELECT id FROM photos WHERE id=$1 FOR UPDATE', [id]);
    const photo = await deletionPhoto(id, client);
    if (!photo || photo.revision !== revision || photo.published || photo.sold || photo.unresolved) {
      await client.query('ROLLBACK');
      return false;
    }
    if (!photo.deletion_requested_at) {
      await client.query(`UPDATE orders SET photo_id=NULL WHERE photo_id=$1 AND ${verifiedExpired}`, [id]);
      await client.query(`UPDATE photos SET retired_at=now(),deletion_requested_at=now(),revision=revision+1 WHERE id=$1`, [id]);
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function deleteUnsoldPhoto(id: string, revision: number) {
  const photo = await deletionPhoto(id);
  if (!photo || photo.revision !== revision || photo.published || photo.sold || photo.unresolved) return 'blocked';
  const sizes = photo.responsive_preview ? previewWidths(photo.width, photo.height).map(item => item.size) : [];
  // Check S3 versioning and list versions before retiring the listing. If removal
  // fails later, the private deletion request keeps the exact location for retry.
  let remove;
  try { remove = await planPermanentPhotoRemoval(id, photo.storage, sizes); }
  catch { return 'storage'; }
  if (!await claimDeletion(id, revision)) return 'blocked';
  try {
    await remove();
    await db.query(`WITH removed AS (
      DELETE FROM photos WHERE id=$1 AND deletion_requested_at IS NOT NULL RETURNING upload_attempt_id
    ) INSERT INTO deleted_photo_upload_attempts(attempt_id)
      SELECT upload_attempt_id FROM removed WHERE upload_attempt_id IS NOT NULL ON CONFLICT DO NOTHING`, [id]);
  } catch { return 'retry'; }
  return 'done';
}
