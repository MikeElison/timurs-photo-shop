import { requireLocalAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { db } from '../../../../lib/db';
import { smallForm } from '../../../../lib/http-form';
import { mailNeedsAttention } from '../../../../lib/mail-status';
import { appOrigin } from '../../../../lib/security';

export async function POST(request: Request) {
  await requireLocalAdmin(true);
  let id;
  try { id = (await smallForm(request)).get('messageId'); }
  catch { return new Response('Invalid warning dismissal request.', { status: 400 }); }
  if (typeof id !== 'string' || !isPhotoId(id)) return new Response('Invalid email identifier.', { status: 400 });
  const result = await db.query(`UPDATE email_outbox SET warning_dismissed_at=now()
    WHERE id=$1 AND ${mailNeedsAttention}`, [id]);
  const notice = result.rowCount ? 'dismissed' : 'no-warning';
  return Response.redirect(`${appOrigin()}/admin/mail?notice=${notice}`, 303);
}
