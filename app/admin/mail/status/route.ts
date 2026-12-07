import { requireAdmin } from '../../../../lib/admin-access';
import { mailAttentionCount } from '../../../../lib/mail-status';

export async function GET() {
  await requireAdmin();
  return Response.json({ attention: await mailAttentionCount() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
