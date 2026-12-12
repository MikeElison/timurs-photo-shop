import nextEnv from '@next/env';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { isPhotoId } from '../lib/catalog-validation';
import { ObjectPhotoStore, storageFailureKind, type StorageLocation } from '../lib/object-storage';
import { previewFilename, previewSizes } from '../lib/responsive-previews';
import { localRoot } from './local-db-config.mjs';

const assetNames = new Set(['original', previewFilename(), ...previewSizes.map(size => previewFilename(size))]);
const localPhotoRoot = path.join(localRoot, 'photos');
const localLocation = (id: string) => `.local-data/photos/${id}`;
const objectLocation = (bucket: string, prefix: string) => `s3://${bucket}/${prefix}`;

async function entries(folder: string) {
  try { return await readdir(folder, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function report() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || (mode !== '--local' && mode !== '--staging')) {
    console.error('Usage: npm run photos:report-untracked -- --local (or --staging)');
    return 1;
  }
  const staging = mode === '--staging';
  if (!staging && process.env.STAGING_MODE !== '1') nextEnv.loadEnvConfig(process.cwd(), true);
  const backend = process.env.PHOTO_STORAGE ?? 'local';
  const bucket = backend === 's3' ? process.env.S3_BUCKET : undefined;
  if (staging !== (process.env.STAGING_MODE === '1') || (!staging && process.env.LOCAL_CATALOG !== '1') ||
      (backend !== 'local' && backend !== 's3') || (staging && backend !== 's3') || (backend === 's3' && !bucket)) {
    console.error('Use the matching local or staging catalogue settings and configure a bucket for S3 storage.');
    return 1;
  }

  const uploads = new Map<string, Set<string>>();
  function addAsset(location: string, name: string) {
    const files = uploads.get(location) ?? new Set<string>();
    files.add(name);
    uploads.set(location, files);
  }
  if (!staging) {
    try {
      for (const photo of await entries(localPhotoRoot)) {
        if (!photo.isDirectory() || !isPhotoId(photo.name)) continue;
        for (const file of await entries(path.join(localPhotoRoot, photo.name))) {
          if (file.isFile() && assetNames.has(file.name)) addAsset(localLocation(photo.name), file.name);
        }
      }
    } catch {
      console.error('Could not read local photo directories. Check access to .local-data/photos.');
      return 1;
    }
  }
  if (bucket) {
    try {
      for await (const key of new ObjectPhotoStore().listPhotoObjectKeys(bucket)) {
        const [folder, photoId, uploadId, name, ...extraParts] = key.split('/');
        if (folder === 'photos' && isPhotoId(photoId) && isPhotoId(uploadId) && assetNames.has(name) && !extraParts.length) {
          addAsset(objectLocation(bucket, `${folder}/${photoId}/${uploadId}`), name);
        }
      }
    } catch (error) {
      console.error(storageFailureKind(error) === 'denied'
        ? 'S3 denied listing photos/. See the report-only s3:ListBucket permission in docs/object-storage.md.'
        : 'Could not complete the S3 photo listing. Check the bucket, credentials and connection.');
      return 1;
    }
  }

  // Read all catalogue states after scanning storage to include uploads that finished during the scan.
  const { db } = await import('../lib/db');
  let tracked: Set<string>;
  try {
    const { rows } = await db.query<{ id: string; storage: StorageLocation }>('SELECT id,storage FROM photos');
    tracked = new Set(rows.map(({ id, storage }) => storage.backend === 'local'
      ? localLocation(id) : objectLocation(storage.bucket, storage.prefix)));
  } catch {
    console.error('Could not read the photo catalogue. Check PostgreSQL and migrations.');
    return 1;
  } finally { await db.end(); }

  const untracked = [...uploads.keys()].filter(location => !tracked.has(location)).sort();
  console.log(`Dry run (${staging ? 'staging' : 'local'} catalogue). Scanned ${uploads.size} photo location(s).`);
  console.log(`${untracked.length} untracked upload location(s).`);
  for (const location of untracked) console.log(`- ${location} (${[...uploads.get(location)!].sort().join(', ')})`);
  if (untracked.length) console.log('An upload still in progress can appear here. Recheck these locations before considering cleanup.');
  return 0;
}

try { process.exitCode = await report(); }
catch {
  console.error('Could not finish the dry run. Check the catalogue and storage settings.');
  process.exitCode = 1;
}
