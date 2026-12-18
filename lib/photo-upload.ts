import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { InputError, type photoFields } from './catalog-validation';
import { db } from './db';
import { uploadStorage, type StagedPhotoObject } from './object-storage';
import type { CaptureDetails, UploadFormat } from './photo-metadata';
import { rawExtensionError, readImageDetails, readTiffRawFormat } from './read-photo-details';
import { makePreview, removePhoto, storePhoto } from './photo-storage';
import { withPhotoUploadLock } from './photo-upload-lock';
import { previewSizes } from './responsive-previews';

type DraftFields = ReturnType<typeof photoFields>;
type DraftOutcome = 'saved' | 'different' | 'retired' | 'unconfirmed';

async function findAttempt(attemptId: string) {
  const result = await db.query<{ id: string | null; upload_fingerprint: string | null; retired: boolean }>(
    `SELECT id,upload_fingerprint,retired_at IS NOT NULL AS retired FROM photos WHERE upload_attempt_id=$1
     UNION ALL SELECT NULL,NULL,true FROM deleted_photo_upload_attempts WHERE attempt_id=$1`, [attemptId],
  );
  return result.rows[0];
}

function savedOutcome(attempt: NonNullable<Awaited<ReturnType<typeof findAttempt>>>, fingerprint: string): DraftOutcome {
  if (attempt.retired) return 'retired';
  return attempt.upload_fingerprint === fingerprint ? 'saved' : 'different';
}

const insertDraft = (_id: string, persist: () => Promise<boolean>) => persist();

type ProcessedDraft = Omit<Awaited<ReturnType<typeof makePreview>>, 'format' | 'originalWidth' | 'originalHeight'> & {
  format: UploadFormat;
  originalWidth: number | undefined;
  originalHeight: number | undefined;
  capture: CaptureDetails;
};

export function photoFingerprint(fields: DraftFields) {
  return createHash('sha256').update(JSON.stringify(fields)).update('\0');
}

export async function prepareImageDraft(source: Buffer | string, filename: string, expected?: 'jpeg' | 'png') {
  let processed;
  try { processed = await makePreview(source); }
  catch (error) {
    const raw = await readTiffRawFormat(source);
    if (raw) {
      if (expected) throw rawExtensionError(raw);
      throw new InputError(`This file contains ${raw.toUpperCase()} camera RAW data. Export a JPEG or PNG for this form, or upload the original on a shop with RAW uploads enabled.`);
    }
    if (error instanceof InputError) throw error;
    throw new InputError('Could not read this image. Use a valid, single JPEG or PNG of at most 50 megapixels.');
  }
  if (expected && processed.format !== expected) throw new InputError('The contents do not match the image format shown in the filename.');
  return { ...processed, capture: await readImageDetails(source, filename) };
}

export async function savePhotoDraft(attemptId: string, fields: DraftFields, bytes: Buffer, insert = insertDraft, filename = ''): Promise<DraftOutcome> {
  return savePreparedDraft(attemptId, fields, photoFingerprint(fields).update(bytes).digest('hex'), bytes, () => prepareImageDraft(bytes, filename), insert);
}

export async function savePreparedDraft(
  attemptId: string, fields: DraftFields, fingerprint: string, original: Buffer | StagedPhotoObject,
  prepare: () => Promise<ProcessedDraft>, insert = insertDraft,
): Promise<DraftOutcome> {
  const existing = await findAttempt(attemptId);
  if (existing) return savedOutcome(existing, fingerprint);

  const processed = await prepare();
  // Concurrent submissions use separate object locations. Only the unique attempt can win the insert.
  const id = randomUUID();
  const storage = uploadStorage(id);
  await storePhoto(id, original, processed.preview, storage, processed.variants);
  let insertUncertain = false;
  try {
    const saved = await insert(id, () => withPhotoUploadLock(attemptId, async client => {
      const result = await client.query(`INSERT INTO photos(id,title,collection,description,width,height,original_width,original_height,prices,storage,
      original_format,original_bytes,original_colour_profile,image_description,responsive_preview,upload_attempt_id,upload_fingerprint,capture_details)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15,$16,$17
      WHERE NOT EXISTS (SELECT 1 FROM deleted_photo_upload_attempts WHERE attempt_id=$15)
      ON CONFLICT (upload_attempt_id) DO NOTHING`,
      [id, fields.title, fields.collection, fields.description, processed.width, processed.height, processed.originalWidth,
        processed.originalHeight, fields.prices, storage, processed.format, processed.byteLength, processed.colourProfile,
        fields.imageDescription, attemptId, fingerprint, processed.capture]);
      return Boolean(result.rowCount);
    }));
    if (saved) return 'saved';
  } catch { insertUncertain = true; }

  const confirmed = await findAttempt(attemptId).catch(() => undefined);
  // An interrupted insert may still be running. Keep its files unless we know it cannot own the draft.
  if (confirmed ? confirmed.id !== id : !insertUncertain) {
    const sizes = previewSizes.filter(size => processed.variants[size]);
    await removePhoto(id, storage, sizes).catch(() => console.error('Unused photo upload could not be cleaned up.', { photoId: id }));
  }
  if (confirmed) return savedOutcome(confirmed, fingerprint);
  console.warn('Could not confirm photo upload in PostgreSQL.', { photoId: id });
  return 'unconfirmed';
}
