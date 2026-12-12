import 'server-only';
import { randomUUID } from 'node:crypto';
import { db } from './db';
import { makeReceiptPdf, type PaidReceipt } from './receipt-pdf';
import { sendMail, MailDeliveryError, type MailMessage, type MailTransport } from './mail-transport';

const retryDelays = [15, 45, 120, 240];
const maxAttempts = retryDelays.length + 1;
type ClaimedMail = MailMessage & { attempts: number; lease_id: string };

async function markUnsendable(transports: MailTransport[], messageId: string | null) {
  await db.query(`UPDATE email_outbox SET failed_at=now(), lease_id=NULL, lease_until=NULL,
    failure_code=CASE
      WHEN send_until<=now() THEN 'link_expired'
      WHEN transport='resend' AND first_attempt_at<=now()-interval '23 hours' THEN 'retry_window_closed'
      ELSE 'retries_exhausted'
    END
    WHERE transport=ANY($1) AND ($2::uuid IS NULL OR id=$2)
      AND delivered_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until<=now())
      AND (send_until<=now() OR (transport='resend' AND first_attempt_at<=now()-interval '23 hours') OR attempts>=$3)`,
  [transports, messageId, maxAttempts]);
}

async function claim(transports: MailTransport[], messageId: string | null) {
  // Claim in one SQL statement. The short lease gives another worker a way to
  // recover after a process stops, without holding a DB lock during delivery.
  const result = await db.query<ClaimedMail>(`WITH due AS (
    SELECT id FROM email_outbox WHERE transport=ANY($1) AND ($2::uuid IS NULL OR id=$2)
      AND delivered_at IS NULL AND failed_at IS NULL AND next_attempt_at<=now()
      AND (lease_until IS NULL OR lease_until<=now())
      AND (send_until IS NULL OR send_until>now())
      AND (transport='local' OR first_attempt_at IS NULL OR first_attempt_at>now()-interval '23 hours')
      AND attempts<$3
    ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE email_outbox mail SET attempts=attempts+1, first_attempt_at=coalesce(first_attempt_at,now()),
    lease_id=$4, lease_until=now()+interval '90 seconds'
  FROM due WHERE mail.id=due.id RETURNING mail.*`, [transports, messageId, maxAttempts, randomUUID()]);
  return result.rows[0] as ClaimedMail | undefined;
}

async function prepareAttachment(message: ClaimedMail) {
  if (!message.receipt_order_id || message.receipt_pdf) return true;
  const receipt = await db.query<PaidReceipt>(`SELECT id,photo_title,photo_collection,licence,licence_terms,amount,currency,email,paid_at
    FROM orders WHERE id=$1 AND status='paid'`, [message.receipt_order_id]);
  if (!receipt.rowCount) throw new MailDeliveryError('receipt_unavailable', false);
  const pdf = await makeReceiptPdf(receipt.rows[0]);
  // Save the exact bytes before sending, so retries carry the same attachment.
  const saved = await db.query(`UPDATE email_outbox SET receipt_pdf=$3
    WHERE id=$1 AND lease_id=$2 AND lease_until>now() RETURNING receipt_pdf`, [message.id, message.lease_id, pdf]);
  if (!saved.rowCount) return false;
  message.receipt_pdf = saved.rows[0].receipt_pdf;
  return true;
}

async function recordFailure(message: ClaimedMail, error: unknown) {
  const failure = error instanceof MailDeliveryError ? error : new MailDeliveryError('worker_error', true);
  const delay = failure.retry && retryDelays[message.attempts - 1] !== undefined
    ? Math.min(86400, Math.max(failure.retryAfter, retryDelays[message.attempts - 1]))
    : null;
  await db.query(`UPDATE email_outbox SET lease_id=NULL, lease_until=NULL,
    next_attempt_at=coalesce(now()+$3*interval '1 second',now()),
    failed_at=CASE
      WHEN $3::int IS NULL OR send_until<=now()+$3*interval '1 second'
        OR (transport='resend' AND first_attempt_at+interval '23 hours'<=now()+$3*interval '1 second') THEN now()
      ELSE NULL END,
    failure_code=CASE
      WHEN $3::int IS NULL AND $4 THEN 'retries_exhausted'
      WHEN send_until<=now()+$3*interval '1 second' THEN 'link_expired'
      WHEN transport='resend' AND first_attempt_at+interval '23 hours'<=now()+$3*interval '1 second' THEN 'retry_window_closed'
      ELSE $5 END
    WHERE id=$1 AND lease_id=$2`, [message.id, message.lease_id, delay, failure.retry, failure.code]);
}

export async function deliverOutbox({ messageId = null, send = sendMail, limit = 25, onProgress }: {
  messageId?: string | null; send?: (message: MailMessage) => Promise<string | null>; limit?: number;
  onProgress?: () => Promise<void>;
} = {}) {
  const transports: MailTransport[] = process.env.MAIL_TRANSPORT === 'resend' ? ['local', 'resend'] : ['local'];
  await markUnsendable(transports, messageId);
  let processed = 0;
  for (; processed < limit; processed++) {
    if (processed) await onProgress?.();
    const message = await claim(transports, messageId);
    if (!message) break;
    let providerId: string | null;
    try {
      if (!(await prepareAttachment(message))) continue;
      providerId = await send(message);
    } catch (error) {
      await recordFailure(message, error);
      continue;
    }
    // If this write fails after the provider accepts, the next lease retry
    // uses the same provider key and saved payload.
    await db.query(`UPDATE email_outbox SET delivered_at=now(), provider_message_id=$3,
      lease_id=NULL, lease_until=NULL, failure_code=NULL
      WHERE id=$1 AND lease_id=$2`, [message.id, message.lease_id, providerId]);
  }
  return processed;
}
