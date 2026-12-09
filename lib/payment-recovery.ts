import 'server-only';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { db } from './db';
import { checkoutMatchesOrder, fulfilSession, type PaymentOrder } from './orders';

export const paymentIssues = {
  photo_retired: 'Payment was confirmed after this test photo was permanently retired. The receipt was queued without a download link. Review the order in Stripe.',
  missing_session: 'No Stripe checkout was saved. If you locate the checkout in Stripe, enter its Checkout Session ID below so the shop can verify it.',
  stripe_unavailable: 'The Stripe check failed. The shop will retry automatically.',
  session_unavailable: 'Stripe could not find this checkout. Check the Session ID and confirm the worker uses the same sandbox as the shop.',
  session_mismatch: 'The Stripe checkout details differ from this order. Compare the reference, amount and currency in Stripe.',
  payment_unconfirmed: 'Checkout completed and payment is still unconfirmed. The shop will check again.',
  fulfilment_failed: 'Stripe confirmed payment. The shop will retry preparing the purchase email and download.',
};

type PaymentIssue = keyof typeof paymentIssues;
type ClaimedOrder = PaymentOrder & { payment_check_token: string; payment_candidate_session_id: string | null };

async function recordCheck(
  order: ClaimedOrder, issue: PaymentIssue | null, retrySeconds: number | null,
  { expired = false, verifiedSessionId = null }: { expired?: boolean; verifiedSessionId?: string | null } = {},
) {
  // A later claim, a newly bound session or a paid webhook can supersede this check.
  await db.query(`UPDATE orders SET payment_issue=$3, payment_checked_at=now(), payment_check_token=NULL,
    payment_check_after=now()+$4::int*interval '1 second',
    status=CASE WHEN $5 THEN 'expired' WHEN $6::text IS NOT NULL THEN 'pending' ELSE status END,
    stripe_session_id=coalesce(stripe_session_id,$6),
    payment_candidate_session_id=CASE WHEN $4::int IS NULL OR $6::text IS NOT NULL THEN NULL ELSE payment_candidate_session_id END
    WHERE id=$1 AND payment_check_token=$2 AND status IN ('pending', 'checkout_failed')`,
  [order.id, order.payment_check_token, issue, retrySeconds, expired, verifiedSessionId]);
}

async function checkPayment(stripe: Stripe, order: ClaimedOrder) {
  const sessionId = order.stripe_session_id ?? order.payment_candidate_session_id;
  if (!sessionId) return recordCheck(order, 'missing_session', null);

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
      return recordCheck(order, 'session_unavailable', null);
    }
    return recordCheck(order, 'stripe_unavailable', 300);
  }
  if (session.id !== sessionId || !checkoutMatchesOrder(session, order)) return recordCheck(order, 'session_mismatch', null);
  if (session.payment_status === 'paid') {
    try { await fulfilSession(session); }
    catch { await recordCheck(order, 'fulfilment_failed', 300); }
    return;
  }
  const verifiedSessionId = order.stripe_session_id ? null : session.id;
  if (session.payment_status === 'unpaid') {
    if (session.status === 'expired') return recordCheck(order, null, null, { expired: true, verifiedSessionId });
    if (session.status === 'open') return recordCheck(order, null, 300, { verifiedSessionId });
  }
  return recordCheck(order, 'payment_unconfirmed', 900, { verifiedSessionId });
}

export async function checkDuePayments(stripe: Stripe, orderId: string | null = null) {
  // Reuse the scheduling column as a short lease. A crashed worker's batch
  // becomes due again. Also recover a candidate whose schedule an older worker cleared.
  const result = await db.query<ClaimedOrder>(`WITH due AS (
    SELECT id FROM orders WHERE status IN ('pending', 'checkout_failed')
      AND (payment_check_after<=now() OR (payment_check_after IS NULL AND payment_candidate_session_id IS NOT NULL))
      AND ($2::uuid IS NULL OR id=$2)
    ORDER BY payment_check_after,id LIMIT 8 FOR UPDATE SKIP LOCKED
  ) UPDATE orders o SET payment_check_token=$1, payment_check_after=now()+interval '2 minutes'
    FROM due WHERE o.id=due.id RETURNING o.id,o.stripe_session_id,o.amount,o.currency,o.payment_check_token,
      o.payment_candidate_session_id`, [randomUUID(), orderId]);
  const checked = await Promise.allSettled(result.rows.map(order => checkPayment(stripe, order)));
  if (checked.some(result => result.status === 'rejected')) throw new Error('Could not save all Stripe payment checks.');
  return checked.length;
}

export function isStripeTestSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^cs_test_[A-Za-z0-9_-]{1,248}$/.test(value);
}

export async function queuePaymentCheck(orderId: string, candidateSessionId: string | null = null) {
  if (candidateSessionId !== null && !isStripeTestSessionId(candidateSessionId)) return false;
  const result = await db.query(`UPDATE orders SET payment_check_after=now(), payment_check_token=NULL, payment_candidate_session_id=$2
    WHERE id=$1 AND status IN ('pending', 'checkout_failed')
      AND ((stripe_session_id IS NOT NULL AND $2::text IS NULL) OR (stripe_session_id IS NULL AND $2::text IS NOT NULL))
      AND (payment_check_token IS NULL OR payment_check_after<=now())
      AND (payment_checked_at IS NULL OR payment_checked_at<=now()-interval '30 seconds')`, [orderId, candidateSessionId]);
  return result.rowCount === 1;
}
