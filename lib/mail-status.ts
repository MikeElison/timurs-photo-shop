import 'server-only';
import { adminSearch, collectionHref } from './admin-search';
import { db, queryPageWithTotal } from './db';
import { MAIL_PAGE_SIZE, parsePage } from './pagination';

export const outboxPath = '/admin/mail';

export function outboxHref(q: unknown, requestedPage: unknown, notice: string) {
  const search = adminSearch(q);
  const page = parsePage(requestedPage);
  return collectionHref(outboxPath, {
    ...(search && { q: search }), ...(page > 1 && { page: String(page) }), ...(notice && { notice }),
  });
}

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

type OutboxMessage = {
  id: string; recipient: string; subject: string; body: string | null;
  created_at: Date; delivered_at: Date | null; transport: 'local' | 'resend'; attempts: number; next_attempt_at: Date;
  failed_at: Date | null; failure_code: string | null; processing: boolean | null; needs_attention: boolean;
  has_receipt: boolean; can_retry: boolean; buyer_label: string | null; receipt_order_id: string | null; order_archived: boolean;
};

export function listOutboxPage(q: string, page: number, staging: boolean) {
  const recipientFilter = `WHERE ($1::text = '' OR strpos(lower(email_outbox.recipient), lower($1)) > 0)`;
  const orderBy = 'needs_attention DESC, sort_time DESC, id';
  return queryPageWithTotal<OutboxMessage>({
    filteredFrom: `email_outbox ${recipientFilter}`,
    pageSql: `SELECT email_outbox.id,recipient,subject,${outboxPreviewBody(staging)} AS body,
      email_outbox.created_at,delivered_at,transport,attempts,next_attempt_at,
      failed_at,failure_code,lease_until>now() AS processing, (${mailNeedsAttention}) AS needs_attention,
      coalesce(warning_dismissed_at, email_outbox.created_at) AS sort_time,
      receipt_pdf IS NOT NULL AS has_receipt, (${retryableMail}) AS can_retry, buyer.buyer_label, receipt_order_id,
      buyer.archived_at IS NOT NULL AS order_archived
      FROM email_outbox LEFT JOIN orders buyer ON buyer.id=receipt_order_id
      ${recipientFilter} ORDER BY ${orderBy} LIMIT $2 OFFSET $3`,
    orderBy,
    values: [q, MAIL_PAGE_SIZE, (page - 1) * MAIL_PAGE_SIZE],
  });
}

export async function mailAttentionCount() {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM email_outbox WHERE ${mailNeedsAttention}`,
  );
  return result.rows[0].count;
}
