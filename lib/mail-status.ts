import 'server-only';
import { db } from './db';

export const mailNeedsAttention = 'failed_at IS NOT NULL AND delivered_at IS NULL AND warning_dismissed_at IS NULL';

export const retryableMail = `failed_at IS NOT NULL AND delivered_at IS NULL
  AND (send_until IS NULL OR send_until>now())
  AND (transport='local' OR first_attempt_at>now()-interval '23 hours' OR first_attempt_at IS NULL)`;

export function outboxPreviewBody(staging: boolean) {
  // A change to delivery settings cannot expose older emails to real addresses.
  return staging
    ? `CASE WHEN transport='local' AND lower(recipient) LIKE '%.invalid' AND dedupe_key NOT LIKE 'login:%' THEN body END`
    : `CASE WHEN transport='local' THEN body END`;
}

export async function mailAttentionCount() {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM email_outbox WHERE ${mailNeedsAttention}`,
  );
  return result.rows[0].count;
}
