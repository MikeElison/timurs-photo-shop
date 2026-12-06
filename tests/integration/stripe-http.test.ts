import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import Stripe from 'stripe';
import { db } from '../../lib/db';
import { storePhoto, removePhoto } from '../../lib/photo-storage';
import { handleCheckout } from '../../lib/checkout-http';
import { handleStripeWebhook } from '../../lib/stripe-webhook-http';
import { TEST_LICENCES } from '../../lib/security';

const base = 'http://127.0.0.1:3000', secret = 'whsec_synthetic_not_a_real_secret';
const previous = { NODE_ENV: process.env.NODE_ENV, LOCAL_CATALOG: process.env.LOCAL_CATALOG, APP_URL: process.env.APP_URL };
before(() => { Object.assign(process.env, { NODE_ENV: 'development', LOCAL_CATALOG: '1', APP_URL: base }); });
after(async () => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await db.end();
});

const prices = { GBP: { personal: 1729, commercial: 6500 }, EUR: { personal: 2100, commercial: 7800 }, USD: { personal: 2300, commercial: 8500 } };
async function fixture() {
  const id = randomUUID(), email = `stripe-http-${randomUUID()}@example.invalid`;
  await storePhoto(id, Buffer.from('private fixture original'), Buffer.from('preview fixture'));
  await db.query('INSERT INTO photos(id,title,collection,description,width,height,prices,published) VALUES($1,$2,$3,$4,360,180,$5,true)', [id, 'TEST Stripe transport fixture', 'Tests', 'Disposable fixture', prices]);
  return { id, email };
}
async function cleanup(id: string, email: string) {
  const mail = await db.query('DELETE FROM email_outbox WHERE recipient=$1 RETURNING id', [email]);
  await db.query('DELETE FROM orders WHERE photo_id=$1', [id]);
  await db.query('DELETE FROM photos WHERE id=$1', [id]);
  await removePhoto(id);
  for (const row of mail.rows) await unlink(`.local-data/mail/${row.id}.txt`).catch(() => {});
}
function checkoutRequest(id: string, email: string, fields: Record<string, string> = {}, origin = base) {
  return new Request(`${base}/api/checkout`, { method: 'POST', headers: { host: '127.0.0.1:3000', origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ photoId: id, email, currency: 'GBP', licence: 'personal', ...fields }) });
}
function stripeWithTransport(transport: typeof fetch) {
  return new Stripe('sk_test_synthetic', { httpClient: Stripe.createFetchHttpClient(transport), maxNetworkRetries: 0 });
}

test('Checkout SDK request uses all six catalogue prices, ignores submitted amounts, snapshots terms, and rejects unavailable photos', async () => {
  const { id, email } = await fixture();
  const calls: { fields: URLSearchParams; headers: Headers }[] = [];
  let failure = false, unsafeURL = false;
  const stripe = stripeWithTransport(async (url, init) => {
    assert.equal(String(url), 'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(init?.method, 'POST');
    calls.push({ fields: new URLSearchParams(String(init?.body)), headers: new Headers(init?.headers) });
    if (failure) return Response.json({ error: { type: 'api_error', message: 'Synthetic outage' } }, { status: 503 });
    return Response.json({ id: `cs_test_${randomUUID()}`, livemode: false, url: unsafeURL ? 'https://example.invalid/checkout' : 'https://checkout.stripe.com/c/pay/cs_test_synthetic' });
  });
  try {
    for (const currency of ['GBP', 'EUR', 'USD'] as const) for (const licence of ['personal', 'commercial'] as const) {
      const response = await handleCheckout(checkoutRequest(id, `  ${email.toUpperCase()}  `, { currency, licence, amount: '1' }), () => stripe);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).url, 'https://checkout.stripe.com/c/pay/cs_test_synthetic');
      const { fields, headers } = calls.at(-1)!;
      const orderId = fields.get('metadata[order_id]');
      assert.equal(fields.get('line_items[0][price_data][unit_amount]'), String(prices[currency][licence]));
      assert.equal(fields.get('line_items[0][price_data][currency]'), currency.toLowerCase());
      assert.equal(fields.get('allowed_payment_method_types[0]'), 'card');
      assert.equal(fields.get('customer_email'), email);
      assert.equal(fields.get('client_reference_id'), orderId);
      assert.equal(fields.get('success_url'), `${base}/checkout/return`);
      assert.equal(headers.get('idempotency-key'), `checkout:${orderId}`);
      const order = (await db.query('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
      assert.equal(order.amount, prices[currency][licence]);
      assert.equal(order.currency, currency);
      assert.equal(order.licence_terms, TEST_LICENCES[licence]);
      assert.equal(order.status, 'pending');
      assert.ok(order.stripe_session_id);
    }
    const count = calls.length;
    assert.equal((await handleCheckout(checkoutRequest(id, 'bad-email'), () => stripe)).status, 400);
    assert.equal((await handleCheckout(checkoutRequest(id, email, { currency: 'CAD' }), () => stripe)).status, 400);
    assert.equal((await handleCheckout(checkoutRequest(id, email, {}, 'https://example.invalid'), () => stripe)).status, 403);
    assert.equal((await handleCheckout(checkoutRequest('quiet-tide', email), () => stripe)).status, 400);
    await db.query('UPDATE photos SET published=false WHERE id=$1', [id]);
    assert.equal((await handleCheckout(checkoutRequest(id, email), () => stripe)).status, 404);
    assert.equal(calls.length, count);
    await db.query('UPDATE photos SET published=true WHERE id=$1', [id]);
    failure = true;
    assert.equal((await handleCheckout(checkoutRequest(id, email), () => stripe)).status, 503);
    failure = false; unsafeURL = true;
    assert.equal((await handleCheckout(checkoutRequest(id, email), () => stripe)).status, 503);
    assert.equal((await db.query("SELECT 1 FROM orders WHERE photo_id=$1 AND status='checkout_failed'", [id])).rowCount, 2);
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [email])).rowCount, 0);
  } finally { await cleanup(id, email); }
});

test('signed webhook handler retrieves payment facts, rejects tampering/live/oversize events, and retries without duplicate fulfilment', async () => {
  const { id, email } = await fixture();
  const orderId = randomUUID(), sessionId = `cs_test_${randomUUID()}`;
  let retrieves = 0, apiFailure = false;
  const session = { id: sessionId, livemode: false, mode: 'payment', payment_status: 'unpaid', metadata: { order_id: orderId }, client_reference_id: orderId, amount_total: prices.GBP.personal, currency: 'gbp' };
  const stripe = stripeWithTransport(async (url, init) => {
    assert.equal(String(url), `https://api.stripe.com/v1/checkout/sessions/${sessionId}`);
    assert.equal(init?.method, 'GET'); retrieves++;
    if (apiFailure) return Response.json({ error: { type: 'api_error', message: 'Synthetic outage' } }, { status: 503 });
    return Response.json(session);
  });
  function eventRequest(type = 'checkout.session.completed', live = false, tamper = false, old = false) {
    // Intentionally claim paid in the event while the retrieved session can be
    // unpaid: only the retrieved payment facts may authorize downloads.
    const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', type, livemode: live, data: { object: { ...session, payment_status: 'paid' } } });
    const signature = stripe.webhooks.generateTestHeaderString({ payload, secret, ...(old ? { timestamp: Math.floor(Date.now() / 1000) - 600 } : {}) });
    return new Request(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': signature }, body: payload + (tamper ? ' ' : '') });
  }
  const send = (request = eventRequest()) => handleStripeWebhook(request, () => stripe, secret);
  const status = async () => (await db.query('SELECT status FROM orders WHERE id=$1', [orderId])).rows[0].status;
  try {
    await db.query('INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,stripe_session_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [orderId, id, email, 'Snapshot title', 'personal', TEST_LICENCES.personal, 'GBP', prices.GBP.personal, sessionId]);
    assert.equal((await send(eventRequest(undefined, false, true))).status, 400);
    assert.equal((await send(eventRequest(undefined, false, false, true))).status, 400);
    assert.equal((await send(eventRequest(undefined, true))).status, 400);
    assert.equal((await send(new Request(`${base}/api/stripe/webhook`, { method: 'POST', body: '{}' }))).status, 400);
    assert.equal((await send(new Request(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': 'synthetic' }, body: 'x'.repeat(256 * 1024 + 1) }))).status, 413);
    assert.equal((await send(eventRequest('charge.succeeded'))).status, 200);
    assert.equal(retrieves, 0);
    assert.equal((await send()).status, 200);
    assert.equal(await status(), 'pending');
    session.payment_status = 'paid'; apiFailure = true;
    assert.equal((await send()).status, 500);
    assert.equal(await status(), 'pending');
    apiFailure = false; session.amount_total = 1;
    assert.equal((await send()).status, 500);
    assert.equal(await status(), 'pending');
    session.amount_total = prices.GBP.personal;
    const results = await Promise.all([send(), send(eventRequest('checkout.session.async_payment_succeeded'))]);
    assert.deepEqual(results.map(result => result.status), [200, 200]);
    assert.equal(await status(), 'paid');
    const messages = await db.query('SELECT body,delivered_at FROM email_outbox WHERE recipient=$1', [email]);
    assert.equal(messages.rowCount, 1);
    assert.ok(messages.rows[0].delivered_at);
    assert.match(messages.rows[0].body, /Access your purchase:/);
  } finally { await cleanup(id, email); }
});
