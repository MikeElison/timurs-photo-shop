import { testOrigin } from './test-environment.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import Stripe from 'stripe';
import { db } from '../../lib/db';
import { storePhoto, removePhoto } from '../../lib/photo-storage';
import { handleCheckout } from '../../lib/checkout-http';
import { handleStripeWebhook } from '../../lib/stripe-webhook-http';
import { hashToken, newToken } from '../../lib/security';
import { LICENCE_DRAFT_VERSION, licenceSnapshot } from '../../lib/licences';
import { checkDuePayments, queuePaymentCheck } from '../../lib/payment-recovery';
import { fulfilSession, issueDownload } from '../../lib/orders';
import { downloadEntitlement } from '../../lib/download-entitlement';
import { CUSTOMER_COOKIE, redeemCustomerAccess, requestCustomerAccess } from '../../lib/customers';
import { deleteUnsoldPhoto } from '../../lib/photo-deletion';

const base = testOrigin, secret = 'whsec_synthetic_not_a_real_secret';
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
function checkoutRequest(id: string, email: string, fields: Record<string, string> = {}, origin = base, customerToken?: string) {
  const currency = fields.currency ?? 'GBP', licence = fields.licence ?? 'personal';
  const expectedAmount = prices[currency as keyof typeof prices]?.[licence as 'personal' | 'commercial'] ?? 1729;
  return new Request(`${base}/api/checkout`, { method: 'POST', headers: { host: new URL(base).host, origin, 'content-type': 'application/x-www-form-urlencoded',
    ...(customerToken ? { cookie: `${CUSTOMER_COOKIE}=${customerToken}` } : {}) }, body: new URLSearchParams({
    photoId: id, email, currency, licence, attemptId: randomUUID(), expectedAmount: String(expectedAmount), licenceVersion: LICENCE_DRAFT_VERSION, ...fields,
  }) });
}
function stripeWithTransport(transport: typeof fetch) {
  return new Stripe('sk_test_synthetic', { httpClient: Stripe.createFetchHttpClient(transport), maxNetworkRetries: 0 });
}

test('payment recovery fulfils one verified payment, closes unpaid sessions and flags unresolved checks', async () => {
  const { id, email } = await fixture();
  const adminToken = newToken();
  type TestSession = Parameters<typeof fulfilSession>[0] & Pick<Stripe.Checkout.Session, 'status' | 'url'>;
  const sessions = new Map<string, TestSession>();
  const lookedUp = new Set<string>();
  let temporaryFailure = false;
  const stripe = stripeWithTransport(async (url, init) => {
    if (init?.method === 'POST') {
      assert.equal(String(url), 'https://api.stripe.com/v1/checkout/sessions');
      const orderId = new URLSearchParams(String(init.body)).get('metadata[order_id]')!;
      const sessionId = `cs_test_${randomUUID()}`;
      const session: TestSession = { id: sessionId, mode: 'payment', livemode: false, status: 'open', payment_status: 'unpaid',
        metadata: { order_id: orderId }, client_reference_id: orderId, amount_total: prices.GBP.personal, currency: 'gbp',
        url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic' };
      sessions.set(sessionId, session);
      return Response.json(session);
    }
    const sessionId = new URL(String(url)).pathname.split('/').at(-1)!;
    assert.ok(sessions.has(sessionId));
    lookedUp.add(sessionId);
    return temporaryFailure ? Response.json({ error: { type: 'api_error' } }, { status: 503 }) : Response.json(sessions.get(sessionId));
  });
  async function checkout() {
    const attemptId = randomUUID();
    assert.equal((await handleCheckout(checkoutRequest(id, email, { attemptId }), () => stripe)).status, 200);
    const order = (await db.query('SELECT id,stripe_session_id FROM orders WHERE checkout_attempt_id=$1', [attemptId])).rows[0];
    return { orderId: order.id as string, session: sessions.get(order.stripe_session_id)!, attemptId };
  }
  const readOrder = async (id: string) => (await db.query('SELECT * FROM orders WHERE id=$1', [id])).rows[0];
  const earlier = async (orderId: string) => db.query("UPDATE orders SET payment_checked_at=now()-interval '6 minutes' WHERE id=$1", [orderId]);

  try {
    const paid = await checkout();
    const expired = await checkout();
    const mismatch = await checkout();
    const open = await checkout();
    const unbound = randomUUID();
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,payment_check_after)
      VALUES($1,$2,$3,'Checkout creation interrupted','personal','Test terms','GBP',1729,now())`, [unbound, id, email]);

    paid.session.status = 'complete'; paid.session.payment_status = 'paid';
    expired.session.status = 'expired';
    mismatch.session.status = 'complete'; mismatch.session.payment_status = 'paid'; mismatch.session.amount_total = 1;
    assert.equal(await checkDuePayments(stripe, paid.orderId), 0, 'Recent orders get a grace period for the webhook');
    assert.equal(await queuePaymentCheck(paid.orderId), true);
    const checks = await Promise.all([checkDuePayments(stripe, paid.orderId), checkDuePayments(stripe, paid.orderId)]);
    assert.equal(checks[0] + checks[1], 1, 'Only one worker claims the order');
    await fulfilSession(paid.session); // The delayed webhook can still arrive after recovery.
    assert.equal((await readOrder(paid.orderId)).status, 'paid');
    const mail = await db.query('SELECT body,receipt_order_id FROM email_outbox WHERE recipient=$1', [email]);
    assert.equal(mail.rowCount, 1);
    assert.equal(mail.rows[0].receipt_order_id, paid.orderId);
    assert.ok(mail.rows[0].body.includes(licenceSnapshot('personal')));
    const token = /#token=([a-f0-9]{64})/.exec(mail.rows[0].body)![1];
    assert.equal((await downloadEntitlement(await issueDownload(token)))?.photo_id, id);

    for (const order of [expired, mismatch, open]) assert.equal(await queuePaymentCheck(order.orderId), true);
    await Promise.all([expired.orderId, mismatch.orderId, unbound].map(orderId => checkDuePayments(stripe, orderId)));
    assert.equal((await readOrder(expired.orderId)).status, 'expired');
    assert.equal((await readOrder(mismatch.orderId)).payment_issue, 'session_mismatch');
    assert.equal((await readOrder(unbound)).payment_issue, 'missing_session');
    assert.equal(await queuePaymentCheck(expired.orderId), false);
    const expiredRetry = await handleCheckout(checkoutRequest(id, email, { attemptId: expired.attemptId }), () => stripe);
    assert.equal(expiredRetry.status, 409);
    assert.equal((await expiredRetry.json()).startNewAttempt, true);
    for (const orderId of [expired.orderId, mismatch.orderId, unbound]) assert.equal((await readOrder(orderId)).access_hash, null);

    temporaryFailure = true;
    await checkDuePayments(stripe, open.orderId);
    assert.equal((await readOrder(open.orderId)).payment_issue, 'stripe_unavailable');
    assert.equal(await checkDuePayments(stripe, open.orderId), 0, 'Temporary Stripe errors back off');
    temporaryFailure = false;
    await earlier(open.orderId);
    assert.equal(await queuePaymentCheck(open.orderId), true);
    await checkDuePayments(stripe, open.orderId);
    assert.equal((await readOrder(open.orderId)).payment_issue, null);
    assert.equal((await readOrder(open.orderId)).status, 'pending');
    assert.equal(await queuePaymentCheck(open.orderId), false, 'Manual checks have a cooldown');
    assert.equal(lookedUp.size, 4);
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [email])).rowCount, 1);

    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '10 minutes')", [hashToken(adminToken), email]);
    const cookie = { Cookie: `timurs_admin=${adminToken}` };
    const orders = `${base}/admin/orders`;
    assert.equal((await fetch(orders, { redirect: 'manual' })).status, 307);
    const html = await (await fetch(orders, { headers: cookie })).text();
    for (const status of ['Paid', 'Checkout expired', 'Checkout open', 'Needs attention']) assert.ok(html.includes(`>${status}</strong>`));
    const attention = await (await fetch(`${orders}?filter=attention`, { headers: cookie })).text();
    assert.ok(attention.includes(mismatch.orderId));
    assert.ok(!attention.includes(paid.orderId));
    assert.ok(!attention.includes(expired.orderId));
    const requestCheck = (origin: string, headers: Record<string, string> = {}) => fetch(`${orders}/check`, {
      method: 'POST', headers: { Origin: origin, ...headers }, redirect: 'manual',
      body: new URLSearchParams({ orderId: mismatch.orderId, filter: 'attention' }),
    });
    await earlier(mismatch.orderId);
    assert.equal((await requestCheck(base)).status, 307);
    assert.equal((await requestCheck('https://example.invalid', cookie)).status, 404);
    const recheck = await requestCheck(base, cookie);
    assert.equal(recheck.status, 303);
    assert.equal(new URL(recheck.headers.get('location')!).searchParams.get('notice'), 'queued');
    assert.equal(new URL(recheck.headers.get('location')!).searchParams.get('filter'), 'attention');
  } finally {
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
    await cleanup(id, email);
  }
});

test('admin reconciles a missing session only after the Stripe worker verifies it', async () => {
  const { id, email } = await fixture();
  const adminToken = newToken();
  const sessions = new Map<string, Parameters<typeof fulfilSession>[0] & Pick<Stripe.Checkout.Session, 'status'>>();
  const stripe = stripeWithTransport(async (url, init) => {
    assert.equal(init?.method, 'GET');
    const session = sessions.get(new URL(String(url)).pathname.split('/').at(-1)!);
    return session ? Response.json(session) : Response.json({ error: { type: 'invalid_request_error', code: 'resource_missing' } }, { status: 404 });
  });
  async function unresolved() {
    const orderId = randomUUID();
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,payment_issue,payment_check_after)
      VALUES($1,$2,$3,'Unbound Checkout session','personal','Test terms','GBP',1729,'checkout_failed','missing_session',NULL)`, [orderId, id, email]);
    return orderId;
  }
  function providerSession(orderId: string, status: Stripe.Checkout.Session.Status, paymentStatus: 'paid' | 'unpaid') {
    const sessionId = `cs_test_${randomUUID()}`;
    const session = { id: sessionId, livemode: false, mode: 'payment' as const, status, payment_status: paymentStatus,
      metadata: { order_id: orderId }, client_reference_id: orderId, amount_total: 1729, currency: 'gbp' };
    sessions.set(sessionId, session);
    return session;
  }
  const readOrder = async (orderId: string) => (await db.query('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
  const queueRecovery = (orderId: string, sessionId: string, signedIn = true) => fetch(`${base}/admin/orders/check`, {
    method: 'POST', redirect: 'manual',
    headers: { Origin: base, ...(signedIn ? { Cookie: `timurs_admin=${adminToken}` } : {}) },
    body: new URLSearchParams({ orderId, sessionId, filter: 'attention' }),
  });
  try {
    const paidOrder = await unresolved();
    const openOrder = await unresolved();
    const expiredOrder = await unresolved();
    const wrongOrder = await unresolved();
    const missingOrder = await unresolved();
    const paid = providerSession(paidOrder, 'complete', 'paid');
    const open = providerSession(openOrder, 'open', 'unpaid');
    const expired = providerSession(expiredOrder, 'expired', 'unpaid');
    const wrong = providerSession(wrongOrder, 'complete', 'paid');
    wrong.client_reference_id = paidOrder;
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '10 minutes')", [hashToken(adminToken), email]);
    assert.equal((await queueRecovery(paidOrder, paid.id, false)).status, 307);
    assert.equal((await queueRecovery(paidOrder, 'cs_live_invalid')).status, 400);
    assert.equal((await readOrder(paidOrder)).payment_candidate_session_id, null);

    for (const [orderId, sessionId] of [
      [paidOrder, paid.id], [openOrder, open.id], [expiredOrder, expired.id],
      [wrongOrder, wrong.id], [missingOrder, 'cs_test_missing'],
    ]) {
      const response = await queueRecovery(orderId, sessionId);
      assert.equal(response.status, 303);
      assert.equal(new URL(response.headers.get('location')!).searchParams.get('notice'), 'queued');
      const queued = await readOrder(orderId);
      assert.equal(queued.payment_candidate_session_id, sessionId);
      assert.equal(queued.stripe_session_id, null, 'The supplied ID is not yet a verified session');
      if (orderId === paidOrder) await db.query('UPDATE orders SET payment_check_after=NULL WHERE id=$1', [orderId]);
      assert.equal(await checkDuePayments(stripe, orderId), 1);
    }
    assert.equal((await readOrder(paidOrder)).status, 'paid');
    assert.equal((await readOrder(paidOrder)).stripe_session_id, paid.id);
    assert.equal((await readOrder(openOrder)).status, 'pending');
    assert.equal((await readOrder(openOrder)).stripe_session_id, open.id);
    assert.equal((await readOrder(expiredOrder)).status, 'expired');
    assert.equal((await readOrder(expiredOrder)).stripe_session_id, expired.id);
    assert.equal((await readOrder(wrongOrder)).stripe_session_id, null);
    assert.equal((await readOrder(wrongOrder)).payment_candidate_session_id, null);
    assert.equal((await readOrder(wrongOrder)).payment_issue, 'session_mismatch');
    assert.equal((await readOrder(wrongOrder)).access_hash, null);
    assert.equal((await readOrder(missingOrder)).status, 'checkout_failed', 'A missing Stripe session is not proof a payment was abandoned');
    assert.equal((await readOrder(missingOrder)).stripe_session_id, null);
    assert.equal((await readOrder(missingOrder)).payment_issue, 'session_unavailable');
    assert.equal((await db.query('SELECT receipt_order_id FROM email_outbox WHERE recipient=$1', [email])).rows[0].receipt_order_id, paidOrder);
    await fulfilSession(paid);
    const messages = await db.query('SELECT receipt_order_id FROM email_outbox WHERE recipient=$1', [email]);
    assert.equal(messages.rowCount, 1);
    assert.equal(messages.rows[0].receipt_order_id, paidOrder);
    await fulfilSession({ ...expired, payment_status: 'paid' });
    assert.equal((await readOrder(expiredOrder)).status, 'paid', 'A verified late payment takes precedence over the earlier expired check');
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE receipt_order_id=$1', [expiredOrder])).rowCount, 1);
  } finally {
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
    await cleanup(id, email);
  }
});

test('Checkout SDK request uses all six catalogue prices, snapshots purchase details, and rejects unavailable photos', async () => {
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
      assert.equal(fields.get('adaptive_pricing[enabled]'), 'false');
      assert.equal(headers.get('idempotency-key'), 'checkout:' + orderId);
      const order = (await db.query('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
      assert.equal(fields.get('success_url'), base + '/checkout/return#attempt=' + order.checkout_attempt_id);
      assert.equal(order.amount, prices[currency][licence]);
      assert.equal(order.currency, currency);
      assert.equal(order.photo_collection, 'Tests');
      assert.equal(order.licence_terms, licenceSnapshot(licence));
      assert.equal(order.status, 'pending');
      assert.ok(order.stripe_session_id);
    }
    const count = calls.length;
    assert.equal((await handleCheckout(checkoutRequest(id, email, { licenceVersion: '' }), () => stripe)).status, 400);
    assert.equal((await handleCheckout(checkoutRequest(id, email, { licenceVersion: 'older-draft' }), () => stripe)).status, 409);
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

test('uncertain and concurrent Checkout retries reuse one order and Stripe key, with price and buyer checks', async () => {
  const { id, email } = await fixture();
  const attemptId = randomUUID(), sessionId = `cs_test_${randomUUID()}`;
  const url = 'https://checkout.stripe.com/c/pay/cs_test_retry';
  const keys = new Set<string>();
  const payloads = new Set<string>();
  let lostResponse = true, stripeStatus = 'open';
  const stripe = stripeWithTransport(async (_url, init) => {
    if (init?.method === 'POST') {
      keys.add(new Headers(init.headers).get('idempotency-key')!);
      payloads.add(String(init.body));
      if (lostResponse) { lostResponse = false; throw new Error('Synthetic transport failure'); }
    }
    return Response.json({ id: sessionId, livemode: false, url, status: stripeStatus, payment_status: 'unpaid' });
  });
  const attempt = (fields: Record<string, string> = {}, buyer = email) => handleCheckout(checkoutRequest(id, buyer, { attemptId, ...fields }), () => stripe);
  try {
    assert.equal((await attempt({ expectedAmount: '1500' })).status, 409);
    assert.equal(keys.size, 0);
    await db.query("UPDATE photos SET prices=jsonb_set(prices,'{GBP,personal}','29') WHERE id=$1", [id]);
    assert.equal((await attempt({ expectedAmount: '29' })).status, 409);
    assert.equal(keys.size, 0);
    assert.equal((await db.query('SELECT 1 FROM orders WHERE photo_id=$1', [id])).rowCount, 0);
    await db.query('UPDATE photos SET prices=$2 WHERE id=$1', [id, prices]);
    assert.equal((await attempt()).status, 503);
    const order = (await db.query('SELECT id, status FROM orders WHERE checkout_attempt_id=$1', [attemptId])).rows[0];
    assert.equal(order.status, 'checkout_failed');
    assert.equal((await attempt({}, 'other@example.invalid')).status, 409);
    assert.equal((await attempt({ licence: 'commercial' })).status, 409);
    const parallel = await Promise.all([attempt(), attempt()]);
    for (const response of parallel) { assert.equal(response.status, 200); assert.equal((await response.json()).url, url); }
    assert.deepEqual([...keys], [`checkout:${order.id}`]);
    assert.equal(payloads.size, 1);
    assert.equal((await db.query('SELECT 1 FROM orders WHERE photo_id=$1', [id])).rowCount, 1);
    assert.equal((await db.query('SELECT status,stripe_session_id FROM orders WHERE id=$1', [order.id])).rows[0].stripe_session_id, sessionId);
    assert.equal((await attempt()).status, 200);
    stripeStatus = 'complete';
    assert.deepEqual((await attempt()).status, 409);
    stripeStatus = 'expired';
    assert.equal((await (await attempt()).json()).startNewAttempt, true);
    assert.equal(keys.size, 1);
    await db.query("UPDATE orders SET status='expired' WHERE id=$1", [order.id]);
    await db.query('UPDATE photos SET published=false WHERE id=$1', [id]);
    const closed = await handleCheckout(checkoutRequest(id, email, { attemptId }), () => {
      assert.fail('A terminal order should not require a payment-provider connection');
    });
    assert.equal(closed.status, 409);
    assert.match((await closed.json()).error, /expired/);
  } finally { await cleanup(id, email); }
});

test('a definitive rejection closes an unsold checkout while an earlier unknown outcome protects it', async () => {
  const refused = await fixture(), uncertain = await fixture();
  const refusedAttempt = randomUUID(), uncertainAttempt = randomUUID();
  const adminToken = newToken();
  let outcome: 'rejected' | 'lost' = 'rejected';
  let requests = 0;
  const stripe = stripeWithTransport(async () => {
    requests++;
    if (outcome === 'lost') throw new Error('Synthetic interrupted provider response');
    return Response.json({ error: { type: 'invalid_request_error', code: 'parameter_missing' } }, { status: 400 });
  });
  const send = ({ id, email }: Awaited<ReturnType<typeof fixture>>, attemptId: string) =>
    handleCheckout(checkoutRequest(id, email, { attemptId }), () => stripe);
  try {
    const declined = await send(refused, refusedAttempt);
    assert.equal(declined.status, 503);
    assert.equal((await declined.json()).startNewAttempt, true);
    assert.equal((await send(refused, refusedAttempt)).status, 409);
    assert.equal(requests, 1);
    const { rows: [closed] } = await db.query(`SELECT id,status,checkout_rejected,stripe_session_id,payment_check_after
      FROM orders WHERE checkout_attempt_id=$1`, [refusedAttempt]);
    assert.equal(closed.status, 'expired');
    assert.equal(closed.checkout_rejected, true);
    assert.equal(closed.stripe_session_id, null);
    assert.equal(closed.payment_check_after, null);
    assert.equal(await checkDuePayments(stripe, closed.id), 0);
    await db.query('INSERT INTO administrators(email) VALUES($1)', [refused.email]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(adminToken), refused.email]);
    const orders = await fetch(`${base}/admin/orders?q=${closed.id}`, { headers: { Cookie: `timurs_admin=${adminToken}` } });
    const html = await orders.text();
    assert.match(html, /Checkout declined/);
    assert.match(html, /No session was created/);
    await db.query('UPDATE photos SET published=false WHERE id=$1', [refused.id]);
    assert.equal(await deleteUnsoldPhoto(refused.id, 1), 'done');
    assert.equal((await db.query('SELECT photo_id FROM orders WHERE id=$1', [closed.id])).rows[0].photo_id, null);

    outcome = 'lost';
    assert.equal((await send(uncertain, uncertainAttempt)).status, 503);
    outcome = 'rejected';
    assert.equal((await (await send(uncertain, uncertainAttempt)).json()).startNewAttempt, false);
    const { rows: [open] } = await db.query(`UPDATE orders SET payment_check_after=now()
      WHERE checkout_attempt_id=$1 RETURNING id,status,checkout_rejected`, [uncertainAttempt]);
    assert.equal(open.status, 'checkout_failed');
    assert.equal(open.checkout_rejected, false);
    assert.equal(await checkDuePayments(stripe, open.id), 1);
    assert.equal((await db.query('SELECT payment_issue FROM orders WHERE id=$1', [open.id])).rows[0].payment_issue, 'missing_session');
    await db.query('UPDATE photos SET published=false WHERE id=$1', [uncertain.id]);
    assert.equal(await deleteUnsoldPhoto(uncertain.id, 1), 'blocked');
  } finally {
    await db.query('DELETE FROM administrators WHERE email=$1', [refused.email]);
    await db.query('DELETE FROM orders WHERE checkout_attempt_id=$1 AND photo_id IS NULL', [refusedAttempt]);
    await cleanup(refused.id, refused.email);
    await cleanup(uncertain.id, uncertain.email);
  }
});

test('overlapping checkout attempts only close after both are definitively rejected', { timeout: 10000 }, async () => {
  const { id, email } = await fixture();
  const attemptId = randomUUID();
  const rejected = () => Response.json({ error: { type: 'invalid_request_error', code: 'parameter_missing' } }, { status: 400 });
  const keys = new Set<string | null>();
  const pending = [0, 1].map(() => {
    const sent = Promise.withResolvers<void>();
    const result = Promise.withResolvers<Response>();
    const stripe = stripeWithTransport(async (_url, init) => {
      keys.add(new Headers(init?.headers).get('idempotency-key'));
      sent.resolve();
      return result.promise;
    });
    return { sent, result, stripe };
  });
  const requests: Promise<Response>[] = [];
  try {
    for (const attempt of pending) {
      const request = handleCheckout(checkoutRequest(id, email, { attemptId }), () => attempt.stripe);
      requests.push(request);
      await Promise.race([attempt.sent.promise, request.then(() => assert.fail('Checkout ended before reaching Stripe'))]);
    }
    const { rows: [order] } = await db.query('SELECT id FROM orders WHERE checkout_attempt_id=$1', [attemptId]);
    assert.deepEqual([...keys], [`checkout:${order.id}`]);
    await db.query('UPDATE photos SET published=false WHERE id=$1', [id]);

    pending[0].result.resolve(rejected());
    assert.equal((await (await requests[0]).json()).startNewAttempt, false);
    assert.equal(await deleteUnsoldPhoto(id, 1), 'blocked', 'The second Stripe request is still outstanding');
    await db.query('UPDATE orders SET payment_check_after=now() WHERE id=$1', [order.id]);
    assert.equal(await checkDuePayments(pending[0].stripe, order.id), 1);
    assert.equal((await db.query('SELECT payment_issue FROM orders WHERE id=$1', [order.id])).rows[0].payment_issue, 'missing_session');

    pending[1].result.resolve(rejected());
    assert.equal((await (await requests[1]).json()).startNewAttempt, true);
    const { rows: [closed] } = await db.query('SELECT status,checkout_rejected,payment_issue FROM orders WHERE id=$1', [order.id]);
    assert.deepEqual(closed, { status: 'expired', checkout_rejected: true, payment_issue: null });
    assert.equal(await deleteUnsoldPhoto(id, 1), 'done');
  } finally {
    for (const attempt of pending) attempt.result.resolve(rejected());
    await Promise.allSettled(requests);
    await db.query('DELETE FROM orders WHERE checkout_attempt_id=$1 AND photo_id IS NULL', [attemptId]);
    await cleanup(id, email);
  }
});

test('a rejection after an SDK retry leaves the original checkout outcome unresolved', async () => {
  const { id, email } = await fixture();
  const attemptId = randomUUID();
  let sent = 0;
  const stripe = new Stripe('sk_test_synthetic', { maxNetworkRetries: 1, httpClient: Stripe.createFetchHttpClient(async () => {
    if (++sent === 1) return Response.json({ error: { type: 'api_error' } }, { status: 503, headers: { 'stripe-should-retry': 'true' } });
    return Response.json({ error: { type: 'invalid_request_error', code: 'parameter_missing' } }, { status: 400 });
  }) });
  try {
    const response = await handleCheckout(checkoutRequest(id, email, { attemptId }), () => stripe);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).startNewAttempt, false);
    assert.equal(sent, 2);
    const order = (await db.query('SELECT status,checkout_rejected FROM orders WHERE checkout_attempt_id=$1', [attemptId])).rows[0];
    assert.deepEqual(order, { status: 'checkout_failed', checkout_rejected: false });
  } finally { await cleanup(id, email); }
});

test('a recovered guest can check out with a verified email and still receives a guest buyer label', async () => {
  const { id, email } = await fixture();
  const attemptId = randomUUID();
  const sessionId = `cs_test_${randomUUID()}`;
  const stripe = stripeWithTransport(async (_url, init) => {
    assert.equal(new URLSearchParams(String(init?.body)).get('customer_email'), email);
    return Response.json({ id: sessionId, livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic' });
  });
  try {
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,buyer_label)
      VALUES($1,$2,$3,'First guest purchase','personal','Test','GBP',1729,'paid',now(),'first_guest')`, [randomUUID(), id, email]);
    await requestCustomerAccess(email, 'recover');
    const mail = (await db.query('SELECT body FROM email_outbox WHERE recipient=$1', [email])).rows[0];
    const token = /#token=([a-f\d]{64})/.exec(mail.body)?.[1];
    const access = await redeemCustomerAccess(token, 'recover');
    assert.ok(access);
    const checkout = await handleCheckout(checkoutRequest(id, 'another@example.invalid', {
      attemptId, useVerifiedEmail: '1', expectedVerifiedEmail: email,
    }, base, access.session), () => stripe);
    assert.equal(checkout.status, 200);
    const order = (await db.query('SELECT id,checkout_verified_email FROM orders WHERE checkout_attempt_id=$1', [attemptId])).rows[0];
    assert.equal(order.checkout_verified_email, true);
    await fulfilSession({ id: sessionId, livemode: false, mode: 'payment', payment_status: 'paid', currency: 'gbp',
      amount_total: 1729, metadata: { order_id: order.id }, client_reference_id: order.id });
    assert.equal((await db.query('SELECT buyer_label FROM orders WHERE id=$1', [order.id])).rows[0].buyer_label, 'returning_guest');
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount, 0);
  } finally {
    await db.query('DELETE FROM customer_sessions WHERE email=$1', [email]);
    await db.query('DELETE FROM customer_access_requests WHERE email_hash=$1', [hashToken(email)]);
    await cleanup(id, email);
  }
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
    await db.query('INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,stripe_session_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [orderId, id, email, 'Snapshot title', 'personal', 'Earlier demo licence', 'GBP', prices.GBP.personal, sessionId]);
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
    assert.equal(messages.rows[0].delivered_at, null, 'Webhook commits the order and queues email without waiting for delivery');
    assert.match(messages.rows[0].body, /Access your purchase:/);
    assert.match(messages.rows[0].body, /Earlier demo licence/);
    assert.doesNotMatch(messages.rows[0].body, /^Collection:/m, 'Orders placed before the migration have no collection snapshot');
  } finally { await cleanup(id, email); }
});

test('Checkout rejects changed customer identity or checkout mode and trusts only the current verified email', async () => {
  const { id, email } = await fixture();
  const token = newToken();
  const otherEmail = `stripe-http-other-${randomUUID()}@example.invalid`, otherToken = newToken();
  const sent: string[] = [];
  const stripe = stripeWithTransport(async (_url, init) => {
    sent.push(new URLSearchParams(String(init?.body)).get('customer_email')!);
    return Response.json({ id: `cs_test_${randomUUID()}`, livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_synthetic' });
  });
  try {
    await db.query('INSERT INTO customer_accounts(email) VALUES($1)', [email]);
    await db.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,'account',now()+interval '1 hour')", [hashToken(token),email]);
    await db.query('INSERT INTO customer_accounts(email) VALUES($1)', [otherEmail]);
    await db.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,'account',now()+interval '1 hour')", [hashToken(otherToken),otherEmail]);

    const staleForms: Record<string, string>[] = [
      { useVerifiedEmail: '1', expectedVerifiedEmail: email }, { useVerifiedEmail: '0' }, { useVerifiedEmail: '1' },
    ];
    for (const fields of staleForms) {
      const request = checkoutRequest(id, email, fields);
      request.headers.set('cookie', `timurs_customer=${otherToken}`);
      const response = await handleCheckout(request, () => stripe);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /Reload the photo page/);
    }
    assert.equal(sent.length, 0, 'A form must be reviewed again if the verified recipient or sign-in mode changed');
    assert.equal((await db.query('SELECT 1 FROM orders WHERE photo_id=$1', [id])).rowCount, 0);

    for (const kind of ['account','guest']) {
      await db.query('UPDATE customer_sessions SET kind=$2 WHERE token_hash=$1', [hashToken(token),kind]);
      const request = checkoutRequest(id, 'another-address@example.invalid', { useVerifiedEmail: '1', expectedVerifiedEmail: email });
      request.headers.set('cookie', `unrelated=1; timurs_customer=${token}; other=2`);
      assert.equal((await handleCheckout(request, () => stripe)).status,200);
      assert.equal(sent.at(-1),email);
    }
    assert.equal((await db.query('SELECT 1 FROM orders WHERE photo_id=$1 AND email=$2',[id,email])).rowCount,2);
    await db.query("UPDATE customer_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[hashToken(token)]);
    const expired = checkoutRequest(id, email, { useVerifiedEmail: '1', expectedVerifiedEmail: email });
    expired.headers.set('cookie', `timurs_customer=${token}`);
    assert.equal((await handleCheckout(expired,()=>stripe)).status,401);
    assert.equal(sent.length,2);
    const guest=checkoutRequest(id,email);guest.headers.set('cookie','timurs_customer=forged');
    assert.equal((await handleCheckout(guest,()=>stripe)).status,200);
    assert.equal(sent.at(-1),email);
  } finally {
    await db.query('DELETE FROM customer_sessions WHERE email=ANY($1)', [[email, otherEmail]]);
    await db.query('DELETE FROM customer_accounts WHERE email=ANY($1)', [[email, otherEmail]]);
    await cleanup(id,email);
  }
});
