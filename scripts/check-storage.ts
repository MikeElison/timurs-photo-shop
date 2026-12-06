import nextEnv from '@next/env';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { uploadStorage, objectClient } from '../lib/object-storage';
import { makePreview, storePhoto, readPreview, readOriginal, removePhoto, assertOriginal } from '../lib/photo-storage';

nextEnv.loadEnvConfig(process.cwd(), true);
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--online')) { console.error('Usage: npm run storage:check [-- --online]'); process.exit(1); }
const id = randomUUID();
let location;
try {
  location = uploadStorage(id);
  if (location.backend !== 's3') throw new Error();
  objectClient();
  console.log('OK: S3 upload configuration is valid. No credentials printed.');
  if (args.includes('--online')) {
    const original = await sharp({ create: { width: 360, height: 180, channels: 3, background: 'teal' } }).png().toBuffer();
    const { preview } = await makePreview(original);
    await storePhoto(id, original, preview, location);
    try {
      await assertOriginal(id, location);
      assert.deepEqual(await readPreview(id, location), preview);
      const downloaded = await readOriginal(id, location);
      assert.deepEqual(Buffer.from(await new Response(downloaded.body).arrayBuffer()), original);
      console.log('OK: Uploaded and retrieved disposable original/preview; original bytes match.');
    } finally { await removePhoto(id, location); }
    console.log('OK: Removed the disposable test objects.');
  }
  console.log('Verify in the provider dashboard that public bucket access and public domains are disabled. Configuration checks do not prove bucket privacy.');
} catch {
  console.error('Storage check failed. Check PHOTO_STORAGE=s3, bucket, endpoint, region, credentials, permissions and connectivity. No credentials printed.');
  console.error('If a network failure interrupted cleanup, inspect the bucket for this disposable prefix: photos/' + id + '/');
  process.exitCode = 1;
} finally { if (location?.backend === 's3') { try { objectClient().destroy(); } catch {} } }
