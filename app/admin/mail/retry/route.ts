import { requireAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { db } from '../../../../lib/db';
import { smallForm } from '../../../../lib/http-form';
import { outboxHref, retryableMail } from '../../../../lib/mail-status';
import { appOrigin } from '../../../../lib/security';
import { logAdminAction } from '../../../../lib/admin-audit';

export async function POST(request: Request) {
  const admin = await requireAdmin(true);
  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid email retry request.', { status: 400 }); }
  const id = form.get('messageId');
  if (typeof id !== 'string' || !isPhotoId(id)) return new Response('Invalid email identifier.', { status: 400 });
  const result = await db.query(`UPDATE email_outbox SET attempts=0, next_attempt_at=now(), failed_at=NULL,
    lease_id=NULL, lease_until=NULL, failure_code=NULL, warning_dismissed_at=NULL
    WHERE id=$1 AND ${retryableMail} AND (transport='local' OR $2::boolean)`,
  [id, process.env.MAIL_TRANSPORT === 'resend']);
  if (result.rowCount) logAdminAction('email_retry_queued', admin, id);
  const href = outboxHref(form.get('q'), form.get('page'), result.rowCount ? 'queued' : 'unavailable');
  return Response.redirect(new URL(href, appOrigin()), 303);
}
