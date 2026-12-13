import { collectionFilters } from '../../../../lib/admin-search';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../../../lib/admin-access';
import { isPhotoId, parsePhotoRevision } from '../../../../lib/catalog-validation';
import { db } from '../../../../lib/db';
import { smallForm } from '../../../../lib/http-form';
import { parsePage } from '../../../../lib/pagination';
import { appOrigin } from '../../../../lib/security';
import { logAdminAction } from '../../../../lib/admin-audit';

export async function POST(request: Request) {
  const admin = await requireAdmin(true);
  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid unpublish request.', { status: 400 }); }
  const id = form.get('photoId');
  const revision = parsePhotoRevision(form.get('revision'));
  if (typeof id !== 'string' || !isPhotoId(id) || revision === undefined) {
    return new Response('Invalid photo or revision.', { status: 400 });
  }

  const result = await db.query(`UPDATE photos SET published=false,featured=false,revision=revision+1,last_edited_at=now()
    WHERE id=$1 AND revision=$2 AND published AND retired_at IS NULL`, [id, revision]);
  if (result.rowCount) {
    logAdminAction('photo_unpublished', admin, id);
    revalidatePath('/');
    revalidatePath('/admin');
    revalidatePath(`/photos/photo-${id}`);
  }
  const url = new URL('/admin', appOrigin());
  const page = parsePage(form.get('page'));
  if (page > 1) url.searchParams.set('page', String(page));
  const filters = collectionFilters(form.get('q'), form.get('visibility'), form.get('sort'), form.get('direction'));
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  url.searchParams.set('unpublish', result.rowCount ? 'done' : 'changed');
  return Response.redirect(url, 303);
}
