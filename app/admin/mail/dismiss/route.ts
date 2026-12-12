import { requireAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { db } from '../../../../lib/db';
import { smallForm } from '../../../../lib/http-form';
import { mailNeedsAttention, outboxHref } from '../../../../lib/mail-status';
import { appOrigin } from '../../../../lib/security';

export async function POST(request: Request) {
  await requireAdmin(true);
  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid warning dismissal request.', { status: 400 }); }
  const id = form.get('messageId');
  if (typeof id !== 'string' || !isPhotoId(id)) return new Response('Invalid email identifier.', { status: 400 });
  const result = await db.query(`UPDATE email_outbox SET warning_dismissed_at=now()
    WHERE id=$1 AND ${mailNeedsAttention}`, [id]);
  const href = outboxHref(form.get('q'), form.get('page'), result.rowCount ? 'dismissed' : 'no-warning');
  return Response.redirect(new URL(href, appOrigin()), 303);
}
