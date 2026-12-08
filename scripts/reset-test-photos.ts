import nextEnv from '@next/env';
import { DeleteObjectCommand, GetBucketVersioningCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { db } from '../lib/db';
import { appOrigin } from '../lib/security';
import { objectClient, storageLocation, type StorageLocation } from '../lib/object-storage';
import { removePhoto } from '../lib/photo-storage';

const [mode, option, ...extra] = process.argv.slice(2);
const staging = process.env.STAGING_MODE === '1';
if (!staging) nextEnv.loadEnvConfig(process.cwd(), true);

type Upload = { id: string; storage: StorageLocation; retired: boolean };

async function purgeVersions(location: Extract<StorageLocation, { backend: 's3' }>) {
  const client = objectClient();
  for (const name of ['original', 'preview.jpg']) {
    const key = `${location.prefix}/${name}`;
    const versionIds: string[] = [];
    let keyMarker: string | undefined, versionMarker: string | undefined;
    for (;;) {
      const page = await client.send(new ListObjectVersionsCommand({ Bucket: location.bucket, Prefix: key,
        KeyMarker: keyMarker, VersionIdMarker: versionMarker }));
      for (const version of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
        if (version.Key === key && version.VersionId) versionIds.push(version.VersionId);
      }
      if (!page.IsTruncated) break;
      if (!page.NextKeyMarker || (page.NextKeyMarker === keyMarker && page.NextVersionIdMarker === versionMarker)) {
        throw new Error('Could not list all versions of the test photo.');
      }
      keyMarker = page.NextKeyMarker;
      versionMarker = page.NextVersionIdMarker;
    }
    for (const versionId of versionIds) {
      await client.send(new DeleteObjectCommand({ Bucket: location.bucket, Key: key, VersionId: versionId }));
    }
  }
}

async function reset() {
  if (extra.length || (option !== undefined && option !== '--apply') || mode !== (staging ? '--staging' : '--local') ||
      (!staging && (process.env.STAGING_MODE === '1' || process.env.LOCAL_CATALOG !== '1'))) {
    throw new Error('Supply the matching --local or --staging option. Add --apply only to execute the reset.');
  }
  appOrigin();
  const uploads = (await db.query<Upload>(`SELECT id,storage,retired_at IS NOT NULL AS retired FROM photos
    WHERE files_removed_at IS NULL ORDER BY created_at,id`)).rows;
  const active = uploads.filter(photo => !photo.retired).length;
  const orders = (await db.query(`SELECT count(*)::int AS count FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE p.files_removed_at IS NULL AND o.status='paid'`)).rows[0].count;
  console.log(`${staging ? 'Staging' : 'Local'} catalogue: ${active} upload(s) to retire, ${uploads.length - active} already retired and awaiting file removal, ${orders} associated paid test order(s).`);
  if (option !== '--apply' || !uploads.length) return;

  const versionedBuckets = new Map<string, boolean>();
  for (const photo of uploads) {
    const location = storageLocation(photo.id, photo.storage);
    if (location.backend === 's3' && !versionedBuckets.has(location.bucket)) {
      const versioning = await objectClient().send(new GetBucketVersioningCommand({ Bucket: location.bucket }));
      versionedBuckets.set(location.bucket, !!versioning.Status);
      if (versioning.Status) {
        // Check version-listing access before changing the catalogue.
        await objectClient().send(new ListObjectVersionsCommand({ Bucket: location.bucket, Prefix: location.prefix + '/' }));
      }
    }
  }

  // Retire the selected uploads together before removing files, so even a
  // partial storage failure leaves every affected download closed. Rows keep
  // the stored file locations for safe retry and preserve order references.
  const ids = uploads.map(photo => photo.id);
  await db.query(`UPDATE photos SET published=false, featured=false, retired_at=now(), revision=revision+1
    WHERE id=ANY($1::uuid[]) AND retired_at IS NULL`, [ids]);
  let removed = 0;
  for (const photo of uploads) {
    try {
      const location = storageLocation(photo.id, photo.storage);
      if (location.backend === 's3' && versionedBuckets.get(location.bucket)) await purgeVersions(location);
      else await removePhoto(photo.id, location);
      await db.query('UPDATE photos SET files_removed_at=now() WHERE id=$1', [photo.id]);
      removed++;
    } catch {
      console.error(`Files for upload ${photo.id} still need removal.`);
    }
  }
  console.log(`Retired ${active} upload(s). Removed original and preview files for ${removed} of ${uploads.length} upload(s). Paid test order records remain available.`);
  if (removed !== uploads.length) process.exitCode = 1;
}

try { await reset(); }
catch (error) {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : error instanceof Error ? error.name : '';
  console.error(`Reset stopped before file removal. Check the command, PostgreSQL migrations and storage permissions${code ? ` (${code})` : ''}.`);
  process.exitCode = 1;
} finally { await db.end(); }
