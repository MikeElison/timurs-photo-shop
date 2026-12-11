import type Stripe from 'stripe';
import { queueMail } from './queue-mail';
import { db } from './db';
import { newToken, hashToken, validToken, appOrigin } from './security';
import { isPhotoId } from './catalog-validation';

export type PaymentOrder = { id: string; stripe_session_id: string | null; amount: number; currency: string };
type PaymentSession = Pick<Stripe.Checkout.Session,
  'id' | 'livemode' | 'mode' | 'payment_status' | 'metadata' | 'amount_total' | 'currency' | 'client_reference_id'>;

export function checkoutMatchesOrder(session: PaymentSession, order: PaymentOrder) {
  return !session.livemode && session.mode === 'payment' &&
    session.metadata?.order_id === order.id && session.amount_total === order.amount &&
    session.currency?.toUpperCase() === order.currency &&
    (order.stripe_session_id ? session.id === order.stripe_session_id : session.client_reference_id === order.id);
}

export async function fulfilSession(session: PaymentSession) {
  if (session.livemode || session.mode !== 'payment' || session.payment_status !== 'paid') throw new Error('A paid test Checkout session is required.');
  const orderId = session.metadata?.order_id;
  if (!orderId || !isPhotoId(orderId)) throw new Error('A valid order reference is required.');
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    // Match the lock order used by checkout and permanent deletion.
    const photo = (await client.query(`SELECT p.retired_at,p.deletion_requested_at
      FROM photos p JOIN orders o ON o.photo_id=p.id WHERE o.id=$1 FOR SHARE OF p`, [orderId])).rows[0];
    const result=await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[orderId]);
    const order=result.rows[0];
    if (!order || !checkoutMatchesOrder(session, order)) throw new Error('Checkout does not match the recorded order.');
    if(order.status!=='paid') {
      if (!['pending', 'checkout_failed', 'expired'].includes(order.status)) throw new Error('Order cannot be fulfilled.');
      if (!photo || !order.photo_id || photo.deletion_requested_at) throw new Error('The unpaid checkout is closed and its photo was deleted.');
      // Only one purchase can be the first confirmed order for an email.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 526104))', [order.email]);
      const retired = Boolean(photo?.retired_at);
      const token = retired ? null : newToken();
      const photoCollection = order.photo_collection ? `Collection: ${order.photo_collection}\n` : '';
      // Recover uncertain Checkout responses using the verified paid session,
      // even if the creating request failed before it saved the session ID.
      const paid = await client.query(`WITH confirmation AS (SELECT clock_timestamp() AS paid_time)
        UPDATE orders o SET status='paid', stripe_session_id=$3, paid_at=c.paid_time,
        buyer_label=coalesce(o.buyer_label,(CASE WHEN EXISTS (
          SELECT 1 FROM orders prior WHERE prior.email=o.email AND prior.status='paid'
        ) THEN 'returning_' ELSE 'first_' END) ||
        (CASE WHEN o.checkout_verified_email OR EXISTS (
          SELECT 1 FROM customer_accounts a WHERE a.email=o.email AND a.verified_at<=c.paid_time
        ) THEN 'registered' ELSE 'guest' END)),
        access_hash=$2, access_expires_at=CASE WHEN $2::text IS NOT NULL THEN c.paid_time+interval '30 days' END, payment_check_after=NULL,
        payment_check_token=NULL, payment_candidate_session_id=NULL, payment_issue=$4
        FROM confirmation c WHERE o.id=$1 RETURNING o.paid_at`, [order.id, token ? hashToken(token) : null, session.id, retired ? 'photo_retired' : null]);
      await queueMail(client, {
        dedupeKey: `purchase:${order.id}`, recipient: order.email,
        subject: retired ? 'Your test purchase receipt · original unavailable' : 'Your Timurs Photography test purchase and receipt',
        body: `TEST PURCHASE — no real payment\nPurchased: ${paid.rows[0].paid_at.toUTCString()}\nOrder: ${order.id}\nPhoto: ${order.photo_title}\n${photoCollection}Licence: ${order.licence}\n\nLicence terms:\n${order.licence_terms}\n\nAmount: ${(order.amount/100).toFixed(2)} ${order.currency}\nA PDF copy of this receipt is attached.` + (retired ? '\n\nThis test payment was confirmed after the photo was permanently retired. Its original is unavailable.' : `\n\nAccess your purchase: ${appOrigin()}/purchases/access#token=${token}\nThis private link works for 30 days in this test environment. It can create fresh download links valid for five minutes. Keep it private.\n\nNeed a fresh access email? ${appOrigin()}/purchases/recover\nAn account is optional. Sign in or create one: ${appOrigin()}/account/sign-in\nAccount and guest purchases have the same recorded price, licence and download rights.`),
        receiptOrderId: order.id, validForSeconds: 30 * 86400,
      });
    }
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
}
export async function purchaseByToken(token: unknown) {
  if(!validToken(token)) return undefined;
  const result=await db.query(`SELECT o.id,o.photo_title,o.licence,o.licence_terms,o.amount,o.currency,
    p.retired_at IS NULL AS can_download FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE o.access_hash=$1 AND o.access_expires_at>now() AND o.status='paid'`, [hashToken(token)]);
  return result.rows[0];
}
export async function issueDownload(token: unknown) {
  if(!validToken(token)) return undefined;
  const download=newToken();
  const result=await db.query(`INSERT INTO download_tokens(token_hash,order_id,expires_at)
    SELECT $2,o.id,now()+interval '5 minutes' FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE o.access_hash=$1 AND o.access_expires_at>now() AND o.status='paid' AND p.retired_at IS NULL RETURNING order_id`,
    [hashToken(token),hashToken(download)]);
  return result.rowCount ? download : undefined;
}
export async function downloadEntitlement(token: unknown) {
  if(!validToken(token)) return undefined;
  const result=await db.query(`SELECT o.id,o.photo_id,p.storage,p.original_format FROM download_tokens d JOIN orders o ON o.id=d.order_id
    JOIN photos p ON p.id=o.photo_id WHERE d.token_hash=$1 AND d.expires_at>now() AND o.status='paid' AND p.retired_at IS NULL`, [hashToken(token)]);
  return result.rows[0];
}
