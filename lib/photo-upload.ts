import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { InputError, type photoFields } from './catalog-validation';
import { db } from './db';
import { uploadStorage } from './object-storage';
import { makePreview, removePhoto, storePhoto } from './photo-storage';
import { previewSizes } from './responsive-previews';

type DraftFields = ReturnType<typeof photoFields>;
type DraftOutcome = 'saved' | 'different' | 'retired' | 'unconfirmed';

async function findAttempt(attemptId: string) {
  const result = await db.query<{ id: string; upload_fingerprint: string; retired_at: Date | null }>(
    'SELECT id,upload_fingerprint,retired_at FROM photos WHERE upload_attempt_id=$1', [attemptId],
  );
  return result.rows[0];
}

function savedOutcome(attempt: NonNullable<Awaited<ReturnType<typeof findAttempt>>>, fingerprint: string): DraftOutcome {
  if (attempt.retired_at) return 'retired';
  return attempt.upload_fingerprint === fingerprint ? 'saved' : 'different';
}

const insertDraft = (text: string, values: unknown[]) => db.query(text, values);

export async function savePhotoDraft(attemptId: string, fields: DraftFields, bytes: Buffer, insert = insertDraft): Promise<DraftOutcome> {
  const fingerprint = createHash('sha256').update(JSON.stringify(fields)).update('\0').update(bytes).digest('hex');
  const existing = await findAttempt(attemptId);
  if (existing) return savedOutcome(existing, fingerprint);

  let processed;
  try { processed = await makePreview(bytes); }
  catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Could not read this image. Use a valid, single JPEG or PNG of at most 50 megapixels.');
  }

  // Concurrent submissions use separate object locations. Only the unique attempt can win the insert.
  const id = randomUUID();
  const storage = uploadStorage(id);
  await storePhoto(id, bytes, processed.preview, storage, processed.variants);
  let insertUncertain = false;
  try {
    const result = await insert(`INSERT INTO photos(id,title,collection,description,width,height,original_width,original_height,prices,storage,
      original_format,original_bytes,original_colour_profile,image_description,responsive_preview,upload_attempt_id,upload_fingerprint)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15,$16) ON CONFLICT (upload_attempt_id) DO NOTHING`,
    [id, fields.title, fields.collection, fields.description, processed.width, processed.height, processed.originalWidth,
      processed.originalHeight, fields.prices, storage, processed.format, processed.byteLength, processed.colourProfile,
      fields.imageDescription, attemptId, fingerprint]);
    if (result.rowCount) return 'saved';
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
