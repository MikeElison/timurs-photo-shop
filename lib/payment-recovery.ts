import 'server-only';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { db } from './db';
import { checkoutMatchesOrder, fulfilSession, type PaymentOrder } from './orders';

export const paymentIssues = {
  photo_retired: 'Payment was confirmed after this test photo was permanently retired. The receipt was queued without a download link. Review the order in Stripe.',
  missing_session: 'No Stripe checkout was saved. If the buyer reports a charge, look up the order reference in Stripe.',
  stripe_unavailable: 'The Stripe check failed. The shop will retry automatically.',
  session_unavailable: 'Stripe could not find this checkout. Check that the worker uses the same sandbox as the shop, then check again.',
  session_mismatch: 'The Stripe checkout details differ from this order. Compare the reference, amount and currency in Stripe.',
  payment_unconfirmed: 'Checkout completed and payment is still unconfirmed. The shop will check again.',
  fulfilment_failed: 'Stripe confirmed payment. The shop will retry preparing the purchase email and download.',
};

type PaymentIssue = keyof typeof paymentIssues;
type ClaimedOrder = PaymentOrder & { payment_check_token: string };

async function recordCheck(order: ClaimedOrder, issue: PaymentIssue | null, retrySeconds: number | null, expired = false) {
  // A later claim, a newly bound session or a paid webhook can supersede this check.
  await db.query(`UPDATE orders SET payment_issue=$3, payment_checked_at=now(), payment_check_token=NULL,
    payment_check_after=now()+$4::int*interval '1 second', status=CASE WHEN $5 THEN 'expired' ELSE status END
    WHERE id=$1 AND payment_check_token=$2 AND status IN ('pending', 'checkout_failed')`,
  [order.id, order.payment_check_token, issue, retrySeconds, expired]);
}

async function checkPayment(stripe: Stripe, order: ClaimedOrder) {
  if (!order.stripe_session_id) return recordCheck(order, 'missing_session', null);

  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(order.stripe_session_id);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
      return recordCheck(order, 'session_unavailable', null);
    }
    return recordCheck(order, 'stripe_unavailable', 300);
  }
  if (!checkoutMatchesOrder(session, order)) return recordCheck(order, 'session_mismatch', null);
  if (session.payment_status === 'paid') {
    try { await fulfilSession(session); }
    catch { await recordCheck(order, 'fulfilment_failed', 300); }
    return;
  }
  if (session.payment_status === 'unpaid') {
    if (session.status === 'expired') return recordCheck(order, null, null, true);
    if (session.status === 'open') return recordCheck(order, null, 300);
  }
  return recordCheck(order, 'payment_unconfirmed', 900);
}

export async function checkDuePayments(stripe: Stripe, orderId: string | null = null) {
  // Reuse the scheduling column as a short lease. A crashed worker's batch
  // becomes due again. No database locks are held while calling Stripe.
  const result = await db.query<ClaimedOrder>(`WITH due AS (
    SELECT id FROM orders WHERE status IN ('pending', 'checkout_failed') AND payment_check_after<=now()
      AND ($2::uuid IS NULL OR id=$2)
    ORDER BY payment_check_after,id LIMIT 8 FOR UPDATE SKIP LOCKED
  ) UPDATE orders o SET payment_check_token=$1, payment_check_after=now()+interval '2 minutes'
    FROM due WHERE o.id=due.id RETURNING o.id,o.stripe_session_id,o.amount,o.currency,o.payment_check_token`, [randomUUID(), orderId]);
  const checked = await Promise.allSettled(result.rows.map(order => checkPayment(stripe, order)));
  if (checked.some(result => result.status === 'rejected')) throw new Error('Could not save all Stripe payment checks.');
  return checked.length;
}

export async function queuePaymentCheck(orderId: string) {
  const result = await db.query(`UPDATE orders SET payment_check_after=now()
    WHERE id=$1 AND stripe_session_id IS NOT NULL AND status IN ('pending', 'checkout_failed')
      AND (payment_check_token IS NULL OR payment_check_after<=now())
      AND (payment_checked_at IS NULL OR payment_checked_at<=now()-interval '30 seconds')`, [orderId]);
  return result.rowCount === 1;
}
