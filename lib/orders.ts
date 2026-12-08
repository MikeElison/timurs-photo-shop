import type Stripe from 'stripe';
import { queueMail } from './queue-mail';
import { db } from './db';
import { newToken, hashToken, validToken, appOrigin } from './security';
import { isPhotoId } from './catalog-validation';
export async function fulfilSession(session: Stripe.Checkout.Session) {
  if (session.livemode || session.mode !== 'payment' || session.payment_status !== 'paid') throw new Error('A paid test Checkout session is required.');
  const orderId = session.metadata?.order_id;
  if (!orderId || !isPhotoId(orderId)) throw new Error('A valid order reference is required.');
  const client=await db.connect();
  try {
    await client.query('BEGIN');
    const result=await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[orderId]);
    const order=result.rows[0];
    if(!order || session.amount_total!==order.amount || session.currency?.toUpperCase()!==order.currency) throw new Error('Checkout does not match the recorded order.');
    if (order.stripe_session_id ? order.stripe_session_id !== session.id : session.client_reference_id !== order.id) throw new Error('Checkout session does not match the order reference.');
    if(order.status!=='paid') {
      if(order.status!=='pending' && order.status!=='checkout_failed') throw new Error('Order cannot be fulfilled.');
      const token=newToken();
      const photoCollection = order.photo_collection ? `Collection: ${order.photo_collection}\n` : '';
      // Recover uncertain Checkout responses using the verified paid session,
      // even if the creating request failed before it saved the session ID.
      const paid = await client.query("UPDATE orders SET status='paid', stripe_session_id=$3, paid_at=now(), access_hash=$2, access_expires_at=now()+interval '30 days' WHERE id=$1 RETURNING paid_at",[order.id,hashToken(token),session.id]);
      await queueMail(client, {
        dedupeKey: `purchase:${order.id}`, recipient: order.email,
        subject: 'Your Timurs Photography test purchase and receipt',
        body: `TEST PURCHASE — no real payment\nPurchased: ${paid.rows[0].paid_at.toUTCString()}\nOrder: ${order.id}\nPhoto: ${order.photo_title}\n${photoCollection}Licence: ${order.licence}\nTerms: ${order.licence_terms}\nAmount: ${(order.amount/100).toFixed(2)} ${order.currency}\nA PDF copy of this receipt is attached.\n\nAccess your purchase: ${appOrigin()}/purchases/access#token=${token}\nThis private link works for 30 days in this test environment. It can create fresh download links valid for five minutes. Keep it private.\n\nNeed a fresh access email? ${appOrigin()}/purchases/recover\nAn account is optional. Sign in or create one: ${appOrigin()}/account/sign-in\nAccount and guest purchases have the same recorded price, licence and download rights.`,
        receiptOrderId: order.id, validForSeconds: 30 * 86400,
      });
    }
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
}
export async function purchaseByToken(token: unknown) {
  if(!validToken(token)) return undefined;
  const result=await db.query("SELECT id,photo_title,licence,licence_terms,amount,currency FROM orders WHERE access_hash=$1 AND access_expires_at>now() AND status='paid'",[hashToken(token)]);
  return result.rows[0];
}
export async function issueDownload(token: unknown) {
  if(!validToken(token)) return undefined;
  const download=newToken();
  const result=await db.query("INSERT INTO download_tokens(token_hash,order_id,expires_at) SELECT $2,id,now()+interval '5 minutes' FROM orders WHERE access_hash=$1 AND access_expires_at>now() AND status='paid' RETURNING order_id",[hashToken(token),hashToken(download)]);
  return result.rowCount ? download : undefined;
}
export async function downloadEntitlement(token: unknown) {
  if(!validToken(token)) return undefined;
  const result=await db.query("SELECT o.id,o.photo_id,p.storage FROM download_tokens d JOIN orders o ON o.id=d.order_id JOIN photos p ON p.id=o.photo_id WHERE d.token_hash=$1 AND d.expires_at>now() AND o.status='paid'",[hashToken(token)]);
  return result.rows[0];
}
