import 'server-only';
import { db } from './db';

// Match only the shop's credential links, including links from older emails that used query parameters.
const credentialLink = 'https?://[^/[:space:]]+/(admin/sign-in|account/confirm|purchases/access)[?#]token=[0-9a-f]{64}(&purpose=(register|login|recover))?(?=[[:space:]]|$)';

export async function redactExpiredMailLinks() {
  const result = await db.query(`WITH expired AS (
    SELECT id FROM email_outbox
    WHERE (delivered_at IS NOT NULL OR failed_at IS NOT NULL)
      AND (lease_until IS NULL OR lease_until<=now())
      AND coalesce(send_until,created_at+interval '30 days')<=now()
      AND body ~ $1
    ORDER BY created_at,id LIMIT 250 FOR UPDATE SKIP LOCKED
  ) UPDATE email_outbox m SET body=regexp_replace(m.body,$1,'[Expired private link removed]','g')
    FROM expired WHERE m.id=expired.id`, [credentialLink]);
  return result.rowCount ?? 0;
}
