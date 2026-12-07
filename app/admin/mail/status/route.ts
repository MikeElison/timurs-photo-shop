import { requireLocalAdmin } from '../../../../lib/admin-access';
import { mailAttentionCount } from '../../../../lib/mail-status';

export async function GET() {
  await requireLocalAdmin();
  return Response.json({ attention: await mailAttentionCount() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
