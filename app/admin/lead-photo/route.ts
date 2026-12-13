import { collectionFilters } from '../../../lib/admin-search';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '../../../lib/admin-access';
import { isPhotoId } from '../../../lib/catalog-validation';
import { db } from '../../../lib/db';
import { smallForm } from '../../../lib/http-form';
import { parsePage } from '../../../lib/pagination';
import { appOrigin } from '../../../lib/security';
import { logAdminAction } from '../../../lib/admin-audit';

export async function POST(request: Request) {
  const admin = await requireAdmin(true);
  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid lead photo request.', { status: 400 }); }
  const id = form.get('photoId'), choice = form.get('choice');
  if (typeof id !== 'string' || !isPhotoId(id) || (choice !== 'set' && choice !== 'clear')) return new Response('Invalid lead photo choice.', { status: 400 });

  let notice = 'unavailable';
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Two administrators can choose a lead at the same time. Serialize the choice.
    await client.query('SELECT pg_advisory_xact_lock(731984)');
    if (choice === 'clear') {
      const result = await client.query('UPDATE photos SET featured=false WHERE id=$1 AND featured', [id]);
      if (result.rowCount) notice = 'cleared';
    } else {
      const result = await client.query('SELECT id FROM photos WHERE id=$1 AND published FOR UPDATE', [id]);
      if (result.rowCount) {
        await client.query('UPDATE photos SET featured=false WHERE featured AND id<>$1', [id]);
        await client.query('UPDATE photos SET featured=true WHERE id=$1', [id]);
        notice = 'set';
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
  if (notice !== 'unavailable') logAdminAction(notice === 'set' ? 'lead_selected' : 'lead_cleared', admin, id);
  revalidatePath('/');
  revalidatePath('/admin');
  const url = new URL('/admin', appOrigin());
  const page = parsePage(form.get('page'));
  if (page > 1) url.searchParams.set('page', String(page));
  const filters = collectionFilters(form.get('q'), form.get('visibility'), form.get('sort'), form.get('direction'));
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  url.searchParams.set('lead', notice);
  return Response.redirect(url, 303);
}
