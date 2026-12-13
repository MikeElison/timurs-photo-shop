import { requireAdmin } from '../../../../lib/admin-access';
import { mailAttentionCount } from '../../../../lib/mail-status';
import { readWorkerHealth } from '../../../../lib/worker-health';

export async function GET() {
  await requireAdmin(false, { passive: true });
  const [attention, worker] = await Promise.all([mailAttentionCount(), readWorkerHealth()]);
  return Response.json({ attention, workerAttention: worker.some(task => task.needsAttention) },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
