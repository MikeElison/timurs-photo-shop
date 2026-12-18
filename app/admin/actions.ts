'use server';
import { revalidatePath } from 'next/cache';
import { redirect, RedirectType } from 'next/navigation';
import { db } from '../../lib/db';
import { requireAdmin } from '../../lib/admin-access';
import { collectionHref, collectionView } from '../../lib/admin-search';
import { photoFields, InputError, isPhotoId, parsePhotoRevision, uploadFile } from '../../lib/catalog-validation';
import { findUploaded } from '../../lib/catalog';
import { savePhotoDraft } from '../../lib/photo-upload';
import { assertPhotoAssets } from '../../lib/photo-storage';
import { previewWidths } from '../../lib/responsive-previews';
import { storageFailureKind } from '../../lib/object-storage';
import { captureDetailsFromForm, hiddenOriginalSpecsFromForm, type RawFormat } from '../../lib/photo-metadata';
import { saveDirectPhotoDraft } from '../../lib/direct-photo-upload';
import { logAdminAction } from '../../lib/admin-audit';
export type ActionState = { message: string; conflict?: boolean; unconfirmed?: boolean };
function failure(error: unknown): ActionState {
  if (error instanceof InputError) return { message: error.message };
  console.error('Catalogue operation failed. Check local database and private storage configuration.');
  return { message: 'Could not save this photo. Check the database and private storage connection, then try again.' };
}
function refresh() { revalidatePath('/'); revalidatePath('/admin'); revalidatePath('/photos/[slug]', 'page'); }
const uploadConflicts = {
  different: 'An earlier attempt saved a draft with different details. Open Your collection to find that draft.',
  retired: 'The draft from this upload was retired. Open Add a new photo to start a new upload.',
};
const editConflict = { message: 'This photo changed since you opened it or is no longer available. Copy any edits you want to keep, then reload the editor.', conflict: true };
export async function uploadPhoto(_previous: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin(true);
  let recognised: RawFormat | undefined;
  try {
    const fields = photoFields(form);
    const attemptId = form.get('attemptId');
    if (typeof attemptId !== 'string' || !isPhotoId(attemptId)) throw new InputError('Reload the upload form and try again.');
    const directUpload = form.get('directUploadId');
    let outcome;
    if (typeof directUpload === 'string') {
      outcome = await saveDirectPhotoDraft(admin, directUpload, attemptId, fields, format => { recognised = format; });
    } else {
      const file = uploadFile(form.get('photo'));
      outcome = await savePhotoDraft(attemptId, fields, Buffer.from(await file.arrayBuffer()), undefined, file.name);
    }
    if (outcome === 'unconfirmed') return { message: 'Could not confirm the photo was saved.', unconfirmed: true };
    if (outcome !== 'saved') return { message: uploadConflicts[outcome], conflict: true };
    logAdminAction('draft_saved', admin, attemptId);
  } catch (error) { return failure(error); }
  refresh();
  redirect('/admin?saved=upload' + (recognised ? '&raw=' + recognised : ''), RedirectType.replace);
}
export async function updatePhoto(_previous: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin(true);
  const status = form.get('status');
  try {
    const id = form.get('id');
    if (typeof id !== 'string' || !isPhotoId(id)) throw new InputError('Invalid photo identifier.');
    const revision = parsePhotoRevision(form.get('revision'));
    if (revision === undefined) {
      return { message: 'Reload the editor to edit this photo.', conflict: true };
    }
    const fields = photoFields(form);
    if (status !== 'published' && status !== 'draft') throw new InputError('Choose Draft or Published.');
    if (status === 'published') {
      const photo = await findUploaded(id, false);
      if (!photo || photo.revision !== revision) return editConflict;
      if (!photo.published) {
        const sizes = photo.responsivePreview ? previewWidths(photo.width, photo.height).map(item => item.size) : [];
        try { await assertPhotoAssets(id, photo.storage, sizes); }
        catch (error) {
          console.error('Publication blocked because photo files are unavailable.', { photoId: id, reason: storageFailureKind(error) });
          return { message: 'This photo is still a draft. Its original or a watermarked preview is unavailable. Check private storage, then try again.' };
        }
      }
    }
    const result = await db.query(`UPDATE photos
      SET title=$2, collection=$3, description=$4, prices=$5, published=$6, featured=featured AND $6, revision=revision+1,
        published_at=CASE WHEN $6 AND NOT published THEN now() ELSE published_at END, last_edited_at=now(),
        image_description=CASE WHEN $9 THEN $8 ELSE image_description END,
        capture_details=COALESCE($10::jsonb,capture_details), hidden_original_specs=COALESCE($11::text[],hidden_original_specs)
      WHERE id=$1 AND revision=$7 AND retired_at IS NULL`,
      [id, fields.title, fields.collection, fields.description, fields.prices, status === 'published', Number(revision),
        fields.imageDescription, form.has('imageDescription'), captureDetailsFromForm(form), hiddenOriginalSpecsFromForm(form)]);
    if (!result.rowCount) return editConflict;
    logAdminAction('photo_saved', admin, id);
  } catch (error) { return failure(error); }
  refresh();
  const view = collectionView(Object.fromEntries(form));
  redirect(collectionHref('/admin', { ...view, saved: status === 'published' ? 'published' : 'draft' }), RedirectType.replace);
}
