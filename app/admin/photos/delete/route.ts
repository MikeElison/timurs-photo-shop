import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../../../lib/admin-access';
import { collectionHref, collectionView } from '../../../../lib/admin-search';
import { isPhotoId, parsePhotoRevision } from '../../../../lib/catalog-validation';
import { smallForm } from '../../../../lib/http-form';
import { deleteUnsoldPhoto } from '../../../../lib/photo-deletion';
import { appOrigin } from '../../../../lib/security';

export async function POST(request: Request) {
  await requireAdmin(true);
  let form: FormData;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid photo deletion request.', { status: 400 }); }
  const id = form.get('photoId');
  const revision = parsePhotoRevision(form.get('revision'));
  if (typeof id !== 'string' || !isPhotoId(id) || revision === undefined || form.get('confirmed') !== 'yes') {
    return new Response('Confirm permanent deletion for this photo.', { status: 400 });
  }
  const result = await deleteUnsoldPhoto(id, revision);
  const view = collectionView(Object.fromEntries(form));
  if (result === 'done' || result === 'retry') {
    revalidatePath('/admin');
    revalidatePath(`/admin/photos/${id}`);
  }
  const destination = result === 'done' ? '/admin' : `/admin/photos/${id}/delete`;
  return Response.redirect(new URL(collectionHref(destination, { ...view, deletion: result }), appOrigin()), 303);
}
