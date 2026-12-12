import { db } from './db-pool';
import { hashToken, validToken } from './security';
import type { StorageLocation } from './object-storage';

type Entitlement = { id: string; photo_id: string; storage: StorageLocation; original_format: string | null; started_at: Date | null };

export async function downloadEntitlement(token: unknown) {
  if (!validToken(token)) return undefined;
  const result = await db.query<Entitlement>(`SELECT o.id,o.photo_id,p.storage,p.original_format,d.started_at
    FROM download_tokens d JOIN orders o ON o.id=d.order_id JOIN photos p ON p.id=o.photo_id
    WHERE d.token_hash=$1 AND d.expires_at>now() AND o.status='paid' AND p.retired_at IS NULL`, [hashToken(token)]);
  return result.rows[0];
}

export async function startDownload(token: string) {
  // Simultaneous first requests may both qualify. Extend the fixed window only once.
  const result = await db.query(`UPDATE download_tokens d
    SET started_at=coalesce(d.started_at,now()),
      expires_at=CASE WHEN d.started_at IS NULL THEN now()+interval '1 hour' ELSE d.expires_at END
    FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE d.token_hash=$1 AND d.order_id=o.id AND d.expires_at>now() AND o.status='paid' AND p.retired_at IS NULL
    RETURNING d.order_id`, [hashToken(token)]);
  return result.rowCount === 1;
}
