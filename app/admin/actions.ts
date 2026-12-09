'use server';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { db } from '../../lib/db';
import { requireAdmin } from '../../lib/admin-access';
import { photoFields, InputError, isPhotoId, parsePhotoRevision, uploadFile } from '../../lib/catalog-validation';
import { makePreview, storePhoto, removePhoto } from '../../lib/photo-storage';
import { previewWidths } from '../../lib/responsive-previews';
import { uploadStorage } from '../../lib/object-storage';
export type ActionState = { message: string; ok?: boolean; revision?: number; conflict?: boolean };
function failure(error: unknown): ActionState {
  if (error instanceof InputError) return { message: error.message };
  console.error('Catalogue operation failed. Check local database and private storage configuration.');
  return { message: 'Could not save this photo. Check the database and private storage connection, then try again.' };
}
function refresh() { revalidatePath('/'); revalidatePath('/admin'); revalidatePath('/photos/[slug]', 'page'); }
export async function uploadPhoto(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin(true);
  try {
    const fields = photoFields(form);
    const file = uploadFile(form.get('photo'));
    const bytes = Buffer.from(await file.arrayBuffer());
    let processed;
    try { processed = await makePreview(bytes); }
    catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError('Could not read this image. Use a valid, single JPEG or PNG of at most 50 megapixels.');
    }
    const id = randomUUID();
    const storage = uploadStorage(id);
    await storePhoto(id, bytes, processed.preview, storage, processed.variants);
    try {
      await db.query(`INSERT INTO photos(id,title,collection,description,width,height,original_width,original_height,prices,storage,
        original_format,original_bytes,original_colour_profile,image_description,responsive_preview) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true)`,
      [id, fields.title, fields.collection, fields.description, processed.width, processed.height, processed.originalWidth,
        processed.originalHeight, fields.prices, storage, processed.format, processed.byteLength, processed.colourProfile, fields.imageDescription]);
    } catch (error) {
      // A lost response is not proof the INSERT failed. Keep the files if we
      // cannot establish that the database has no row referring to them.
      const saved = await db.query('SELECT 1 FROM photos WHERE id=$1', [id]).catch(() => undefined);
      if (saved && !saved.rowCount) await removePhoto(id, storage, previewWidths(processed.width, processed.height).map(item => item.size)).catch(() => {});
      throw error;
    }
    refresh();
    return { message: 'Draft saved. Open Your collection to review its preview, then publish when ready.', ok: true };
  } catch (error) { return failure(error); }
}
export async function updatePhoto(_previous: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin(true);
  try {
    const id = form.get('id');
    if (typeof id !== 'string' || !isPhotoId(id)) throw new InputError('Invalid photo identifier.');
    const revision = parsePhotoRevision(form.get('revision'));
    if (revision === undefined) {
      return { message: 'Reload the collection to edit this photo.', conflict: true };
    }
    const fields = photoFields(form);
    const status = form.get('status');
    if (status !== 'published' && status !== 'draft') throw new InputError('Choose Draft or Published.');
    const result = await db.query<{ revision: number }>(`UPDATE photos
      SET title=$2, collection=$3, description=$4, prices=$5, published=$6, featured=featured AND $6, revision=revision+1,
        published_at=CASE WHEN $6 AND NOT published THEN now() ELSE published_at END, last_edited_at=now(),
        image_description=CASE WHEN $9 THEN $8 ELSE image_description END
      WHERE id=$1 AND revision=$7 AND retired_at IS NULL RETURNING revision`,
      [id, fields.title, fields.collection, fields.description, fields.prices, status === 'published', Number(revision), fields.imageDescription, form.has('imageDescription')]);
    if (!result.rowCount) {
      return { message: 'This photo changed since you opened it or is no longer available. Copy any edits you want to keep, then reload the collection.', conflict: true };
    }
    refresh();
    return { message: status === 'published' ? 'Saved and published to the gallery.' : 'Saved as a draft; hidden from the gallery.', ok: true, revision: result.rows[0].revision };
  } catch (error) { return failure(error); }
}
