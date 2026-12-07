import { requireLocalAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { db } from '../../../../lib/db';
import { smallForm } from '../../../../lib/http-form';
import { retryableMail } from '../../../../lib/mail-status';
import { appOrigin } from '../../../../lib/security';

export async function POST(request: Request) {
  await requireLocalAdmin(true);
  let id;
  try { id = (await smallForm(request)).get('messageId'); }
  catch { return new Response('Invalid email retry request.', { status: 400 }); }
  if (typeof id !== 'string' || !isPhotoId(id)) return new Response('Invalid email identifier.', { status: 400 });
  const result = await db.query(`UPDATE email_outbox SET attempts=0, next_attempt_at=now(), failed_at=NULL,
    lease_id=NULL, lease_until=NULL, failure_code=NULL, warning_dismissed_at=NULL
    WHERE id=$1 AND ${retryableMail} AND (transport='local' OR $2::boolean)`,
  [id, process.env.MAIL_TRANSPORT === 'resend']);
  return Response.redirect(`${appOrigin()}/admin/mail?notice=${result.rowCount ? 'queued' : 'unavailable'}`, 303);
}
