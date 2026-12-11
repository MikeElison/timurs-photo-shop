import { previewWidths } from '../lib/responsive-previews';
import nextEnv from '@next/env';
import { db } from '../lib/db';
import { appOrigin } from '../lib/security';
import type { StorageLocation } from '../lib/object-storage';
import { planPermanentPhotoRemoval } from '../lib/photo-storage';

const [mode, option, ...extra] = process.argv.slice(2);
const staging = process.env.STAGING_MODE === '1';
if (!staging) nextEnv.loadEnvConfig(process.cwd(), true);

type Upload = { id: string; storage: StorageLocation; retired: boolean; width: number; height: number; responsive_preview: boolean };

async function reset() {
  if (extra.length || (option !== undefined && option !== '--apply' && option !== '--resume') || mode !== (staging ? '--staging' : '--local') ||
      (!staging && (process.env.STAGING_MODE === '1' || process.env.LOCAL_CATALOG !== '1'))) {
    throw new Error('Supply the matching --local or --staging option. Use --apply to retire the current uploads or --resume to remove files from an interrupted reset.');
  }
  appOrigin();
  const candidates = (await db.query<Upload>(`SELECT id,storage,width,height,responsive_preview,retired_at IS NOT NULL AS retired FROM photos
    WHERE files_removed_at IS NULL AND deletion_requested_at IS NULL ORDER BY created_at,id`)).rows;
  const active = candidates.filter(photo => !photo.retired).length;
  const orders = (await db.query(`SELECT count(*)::int AS count FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE p.files_removed_at IS NULL AND p.deletion_requested_at IS NULL AND o.status='paid'`)).rows[0].count;
  console.log(`${staging ? 'Staging' : 'Local'} catalogue: ${active} upload(s) to retire, ${candidates.length - active} already retired and awaiting file removal, ${orders} associated paid test order(s).`);
  if (!option || !candidates.length) return;
  const resume = option === '--resume';
  if (!resume && candidates.some(photo => photo.retired)) {
    console.error('An earlier reset is unfinished. Use --resume to remove only the already retired files.');
    process.exitCode = 1;
    return;
  }
  const uploads = candidates.filter(photo => photo.retired === resume);
  if (!uploads.length) return;

  const removals = new Map<string, Awaited<ReturnType<typeof planPermanentPhotoRemoval>>>();
  for (const photo of uploads) {
    const sizes = photo.responsive_preview ? previewWidths(photo.width, photo.height).map(item => item.size) : [];
    removals.set(photo.id, await planPermanentPhotoRemoval(photo.id, photo.storage, sizes));
  }

  // Retire the selected uploads together before removing files, so even a
  // partial storage failure leaves every affected download closed. Rows keep
  // the stored file locations for safe retry and preserve order references.
  const ids = uploads.map(photo => photo.id);
  if (!resume) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Checkout takes a shared lock on the same photo before creating an order.
      const locked = await client.query('SELECT id FROM photos WHERE id=ANY($1) AND retired_at IS NULL ORDER BY id FOR UPDATE', [ids]);
      if (locked.rowCount !== ids.length) {
        console.error('The reset targets changed. Run a fresh dry run or resume the unfinished reset.');
        process.exitCode = 1;
        await client.query('ROLLBACK');
        return;
      }
      const open = await client.query("SELECT id FROM orders WHERE photo_id=ANY($1) AND status IN ('pending','checkout_failed') ORDER BY id", [ids]);
      if (open.rowCount) {
        console.error('Reset stopped. Resolve these test orders in Stripe and Orders before retiring their photos: ' + open.rows.map(order => order.id).join(', '));
        process.exitCode = 1;
        await client.query('ROLLBACK');
        return;
      }
      await client.query("UPDATE photos SET published=false, featured=false, retired_at=now(), revision=revision+1 WHERE id=ANY($1)", [ids]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  let removed = 0;
  for (const photo of uploads) {
    try {
      await removals.get(photo.id)!();
      await db.query('UPDATE photos SET files_removed_at=now() WHERE id=$1', [photo.id]);
      removed++;
    } catch {
      console.error(`Files for upload ${photo.id} still need removal.`);
    }
  }
  console.log(`Retired ${resume ? 0 : active} upload(s). Removed original and preview files for ${removed} of ${uploads.length} upload(s). Paid test order records remain available.`);
  if (removed !== uploads.length) process.exitCode = 1;
}

try { await reset(); }
catch (error) {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : error instanceof Error ? error.name : '';
  console.error(`Reset stopped before file removal. Check the command, PostgreSQL migrations and storage permissions${code ? ` (${code})` : ''}.`);
  process.exitCode = 1;
} finally { await db.end(); }
