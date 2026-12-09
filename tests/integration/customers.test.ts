import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { unlink } from 'node:fs/promises';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { CUSTOMER_COOKIE, customerIdentity, customerPurchases, customerDownload, requestCustomerAccess, redeemCustomerAccess } from '../../lib/customers';
import { hashToken, newToken } from '../../lib/security';
import { storePhoto, removePhoto } from '../../lib/photo-storage';
const base = testOrigin;
after(async () => { await db.end(); });

async function post(route: string, fields: Record<string, string>, cookie = '', origin = base) {
  return fetch(base + route, { method: 'POST', redirect: 'manual', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
}
async function latestToken(email: string, expectedSubject?: string) {
  const { rows } = await db.query('SELECT subject,body FROM email_outbox WHERE recipient=$1 ORDER BY created_at DESC,id DESC', [email]);
  if (expectedSubject) assert.equal(rows[0]?.subject, expectedSubject);
  else assert.ok(rows[0]?.subject.endsWith('for Timurs Photography'));
  const match = rows[0]?.body.match(/#token=([a-f0-9]{64})&purpose=(register|login|recover)/);
  assert.ok(match, 'Expected a private fragment link in the local email');
  return { token: match[1], purpose: match[2] };
}
async function cleanup(emails: string[]) {
  const mail = await db.query('DELETE FROM email_outbox WHERE recipient=ANY($1) RETURNING id', [emails]);
  await db.query('DELETE FROM customer_sessions WHERE email=ANY($1)', [emails]);
  await db.query('DELETE FROM customer_email_tokens WHERE email=ANY($1)', [emails]);
  await db.query('DELETE FROM customer_accounts WHERE email=ANY($1)', [emails]);
  await db.query('DELETE FROM customer_access_requests WHERE email_hash=ANY($1)', [emails.map(hashToken)]);
  for (const row of mail.rows) await unlink(`.local-data/mail/${row.id}.txt`).catch(() => {});
}

test('accounts require email confirmation; verified history includes past and future guest orders; downloads remain private', async () => {
  const email = `customer-${randomUUID()}@example.invalid`, other = `guest-${randomUUID()}@example.invalid`;
  const photoId = randomUUID(), paidId = randomUUID(), pendingId = randomUUID(), otherId = randomUUID(), futureId = randomUUID();
  const original = await sharp({ create: { width: 360, height: 180, channels: 3, background: 'green' } }).png().toBuffer();
  const addOrder = async (id: string, buyer: string, status = 'paid') => db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,access_expires_at)
    VALUES($1,$2,$3,'Purchased title snapshot','commercial','Purchased licence snapshot','EUR',4250,$4,now(),now()-interval '1 day')`, [id, photoId, buyer, status]);
  try {
    await storePhoto(photoId, original, original);
    await db.query('INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES($1,$2,$3,$4,360,180,$5)', [photoId, 'Private customer regression', 'Tests', 'Disposable fixture', {}]);
    await addOrder(paidId, email); await addOrder(pendingId, email, 'pending'); await addOrder(otherId, other);
    const before = (await db.query('SELECT photo_title,licence_terms,currency,amount,email FROM orders WHERE id=$1', [paidId])).rows[0];
    const anonymous = await fetch(base + `/account?email=${email}`, { redirect: 'manual' });
    assert.equal(anonymous.status, 307); assert.ok(anonymous.headers.get('location')?.includes('/account/sign-in'));
    assert.equal(await customerPurchases(newToken()), undefined);
    const request = await post('/account/request', { email: email.toUpperCase(), purpose: 'register' });
    assert.equal(request.status, 303); assert.equal(new URL(request.headers.get('location')!).pathname, '/account/email-sent');
    assert.equal(new URL(request.headers.get('location')!).searchParams.has('limited'), false);
    const sent = await (await fetch(request.headers.get('location')!)).text();
    assert.ok(sent.includes('Check your email')); assert.ok(!sent.includes('name="email"'));
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount, 0);
    const fields = await latestToken(email, 'Verify your email for Timurs Photography');
    for (let check = 0; check < 2; check++) {
      const available = await post('/account/check-link', fields);
      assert.deepEqual(await available.json(), { valid: true });
      assert.ok(available.headers.get('cache-control')?.includes('no-store'));
    }
    assert.deepEqual(await (await post('/account/check-link', { ...fields, purpose: 'recover' })).json(), { valid: false });
    assert.equal((await fetch(base + '/account/confirm')).status, 200);
    assert.equal((await db.query('SELECT 1 FROM customer_email_tokens WHERE token_hash=$1', [hashToken(fields.token)])).rowCount, 1, 'Opening the confirmation page cannot consume the link');
    assert.equal(await redeemCustomerAccess(fields.token, 'recover'), undefined, 'A registration link cannot silently become a guest link');
    const verify = await post('/account/verify', fields);
    assert.equal(verify.status, 303); assert.equal(verify.headers.get('location'), base + '/account');
    const setCookie = verify.headers.get('set-cookie')!;
    assert.ok(setCookie.includes('HttpOnly')); assert.ok(setCookie.includes('SameSite=strict')); assert.ok(setCookie.includes('Max-Age=28800'));
    const cookie = setCookie.split(';')[0], session = cookie.split('=')[1];
    assert.deepEqual(await (await post('/account/check-link', fields)).json(), { valid: false });
    const replay = await post('/account/verify', fields);
    assert.equal(replay.headers.get('location'), base + '/account/link-unavailable?purpose=register');
    const unavailable = await (await fetch(replay.headers.get('location')!)).text();
    assert.ok(unavailable.includes('This email link can’t be used')); assert.ok(unavailable.includes('Email a fresh link'));
    assert.ok(!unavailable.includes('Sign in to an existing account'));
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount, 1);
    const history = await customerPurchases(session); assert.equal(history?.kind, 'account');
    assert.deepEqual(history?.orders.map(row => row.id), [paidId]);
    assert.equal(history?.orders[0].licence_terms, before.licence_terms); assert.equal(history?.orders[0].amount, before.amount);
    const page = await fetch(base + '/account', { headers: { Cookie: cookie } });
    assert.ok(page.headers.get('cache-control')?.includes('no-store'));
    const html = await page.text(); assert.ok(!html.includes('42.50')); assert.ok(!html.includes('Paid:')); assert.ok(html.includes('View purchased licence')); assert.ok(html.includes(paidId)); assert.ok(!html.includes(otherId)); assert.ok(!html.includes(pendingId));
    assert.equal((await fetch(base + '/admin', { headers: { Cookie: cookie }, redirect: 'manual' })).status, 307, 'Customer session is not an admin session');
    assert.equal((await post('/account/download', { orderId: otherId, email: other }, cookie)).status, 404);
    assert.equal((await post('/account/download', { orderId: pendingId }, cookie)).status, 404);
    assert.equal((await post('/account/download', { orderId: paidId })).status, 404);
    const download = await post('/account/download', { orderId: paidId }, cookie);
    assert.equal(download.status, 303);
    const bytes = await fetch(download.headers.get('location')!); assert.equal(bytes.status, 200); assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), original);
    const repeat = await post('/account/download', { orderId: paidId }, cookie);
    assert.notEqual(repeat.headers.get('location'), download.headers.get('location'));
    await addOrder(futureId, email);
    assert.ok((await customerPurchases(session))?.orders.some(row => row.id === futureId), 'New guest purchases appear in the verified account');
    assert.deepEqual((await db.query('SELECT photo_title,licence_terms,currency,amount,email FROM orders WHERE id=$1', [paidId])).rows[0], before);
    assert.equal((await post('/account/logout', {}, cookie)).status, 303);
    assert.equal(await customerIdentity(session), undefined); assert.equal(await customerDownload(session, paidId), undefined);

    // Using the registration form again privately sends a sign-in link.
    await db.query("UPDATE customer_access_requests SET created_at=now()-interval '2 minutes' WHERE email_hash=$1", [hashToken(email)]);
    const repeatRegistration = await post('/account/request', { email, purpose: 'register' });
    assert.equal(repeatRegistration.status, 303);
    const repeatDestination = new URL(repeatRegistration.headers.get('location')!);
    assert.equal(repeatDestination.pathname, '/account/email-sent');
    assert.deepEqual([...repeatDestination.searchParams.keys()], ['retryAt']);
    const fallback = await latestToken(email, 'Your sign-in link for Timurs Photography');
    assert.equal(fallback.purpose, 'login');
    const fallbackSession = await redeemCustomerAccess(fallback.token, fallback.purpose);
    assert.deepEqual(await customerIdentity(fallbackSession?.session), { email, kind: 'account' });
    assert.ok((await customerPurchases(fallbackSession?.session))?.orders.some(row => row.id === paidId));
    assert.equal(await redeemCustomerAccess(fallback.token, fallback.purpose), undefined);
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount, 1);

    // Fresh login is available only for an account that was explicitly registered.
    await db.query("UPDATE customer_access_requests SET created_at=now()-interval '2 minutes' WHERE email_hash=$1", [hashToken(email)]);
    await requestCustomerAccess(email, 'login');
    const login = await latestToken(email); assert.equal(login.purpose, 'login');
    const concurrent = await Promise.all([redeemCustomerAccess(login.token, login.purpose), redeemCustomerAccess(login.token, login.purpose)]);
    assert.equal(concurrent.filter(Boolean).length, 1);
    const signedIn = concurrent.find(Boolean)!;
    await db.query("UPDATE customer_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [hashToken(signedIn.session)]);
    assert.equal(await customerDownload(signedIn.session, paidId), undefined);

    // Guest recovery never creates an account, and remains usable without the old purchase link.
    await post('/account/request', { email: other, purpose: 'recover' });
    const guestVerify = await post('/account/verify', await latestToken(other));
    const guestSetCookie = guestVerify.headers.get('set-cookie')!;
    assert.ok(guestSetCookie.includes('Max-Age=1800'));
    const guestCookie = guestSetCookie.split(';')[0], guestSession = guestCookie.split('=')[1];
    assert.equal((await customerPurchases(guestSession))?.kind, 'guest');
    assert.deepEqual((await customerPurchases(guestSession))?.orders.map(row => row.id), [otherId]);
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [other])).rowCount, 0);
    assert.equal((await post('/account/download', { orderId: paidId }, guestCookie)).status, 404);
    const guestDownload = await post('/account/download', { orderId: otherId }, guestCookie);
    assert.equal(guestDownload.status, 303);
    await db.query("UPDATE orders SET status='pending' WHERE id=$1", [otherId]);
    assert.equal((await fetch(guestDownload.headers.get('location')!)).status, 404, 'Existing download links recheck paid status');
    assert.equal(await customerDownload(guestSession, otherId), undefined);
    await db.query("UPDATE orders SET status='paid' WHERE id=$1", [otherId]);
    await db.query("UPDATE customer_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [hashToken(guestSession)]);
    assert.equal(await customerDownload(guestSession, otherId), undefined, 'Expired guest sessions cannot mint downloads');
    await post('/account/logout', {}, guestCookie); assert.equal(await customerPurchases(guestSession), undefined);
    await db.query("UPDATE customer_access_requests SET created_at=now()-interval '2 minutes' WHERE email_hash=$1", [hashToken(other)]);
    await requestCustomerAccess(other, 'recover');
    const renewed = await latestToken(other); const fresh = await redeemCustomerAccess(renewed.token, renewed.purpose);
    assert.ok(fresh); assert.ok(await customerDownload(fresh.session, otherId));
  } finally {
    await db.query('DELETE FROM orders WHERE photo_id=$1', [photoId]);
    await db.query('DELETE FROM photos WHERE id=$1', [photoId]); await removePhoto(photoId);
    await cleanup([email, other]);
  }
});

test('customer links expire, preserve request throttling after use, and do not disclose unknown accounts', async () => {
  const email = `throttle-${randomUUID()}@example.invalid`, unknown = `unknown-${randomUUID()}@example.invalid`;
  try {
    const absent = await post('/account/request', { email: unknown, purpose: 'login' });
    const register = await post('/account/request', { email, purpose: 'register' });
    assert.equal(absent.status, register.status);
    assert.equal(new URL(absent.headers.get('location')!).pathname, new URL(register.headers.get('location')!).pathname);
    assert.equal(new URL(absent.headers.get('location')!).searchParams.has('limited'), false);
    assert.equal(new URL(register.headers.get('location')!).searchParams.has('limited'), false);
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [unknown])).rowCount, 0);
    const fields = await latestToken(email); assert.ok(await redeemCustomerAccess(fields.token, 'register'));
    await Promise.all(Array.from({ length: 5 }, () => requestCustomerAccess(email, 'login')));
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [email])).rowCount, 1, 'Consuming a link does not remove the 30-second throttle');
    const blocked = await post('/account/request', { email, purpose: 'recover' });
    const blockedUrl = new URL(blocked.headers.get('location')!);
    assert.equal(blockedUrl.searchParams.get('limited'), 'cooldown');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0 && Number(blocked.headers.get('retry-after')) <= 30);
    const unknownBlocked = await post('/account/request', { email: unknown, purpose: 'login' });
    assert.equal(new URL(unknownBlocked.headers.get('location')!).searchParams.get('limited'), 'cooldown');
    assert.ok((await (await fetch(blockedUrl)).text()).includes('No new email was requested this time.'));
    const unchangedDeadline = await post('/account/request', { email, purpose: 'register' });
    assert.equal(new URL(unchangedDeadline.headers.get('location')!).searchParams.get('retryAt'), blockedUrl.searchParams.get('retryAt'), 'Trying again does not extend the cooldown');
    for (let count = 0; count < 4; count++) {
      await db.query("UPDATE customer_access_requests SET created_at=now()-interval '35 seconds' WHERE email_hash=$1", [hashToken(email)]);
      await requestCustomerAccess(email, 'login');
    }
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [email])).rowCount, 5);
    await db.query("UPDATE customer_access_requests SET created_at=now()-interval '2 minutes' WHERE email_hash=$1", [hashToken(email)]);
    const hourly = await post('/account/request', { email, purpose: 'login' });
    const hourlyUrl = new URL(hourly.headers.get('location')!);
    assert.equal(hourlyUrl.searchParams.get('limited'), 'hourly');
    assert.ok(Number(hourly.headers.get('retry-after')) > 3000);
    const hourlyPage = await (await fetch(hourlyUrl)).text();
    assert.ok(hourlyPage.includes('five-request hourly limit'));
    assert.ok(hourlyPage.includes('You can try again at'));
    assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1', [email])).rowCount, 5, 'Five-per-hour limit is independent of outstanding links');
    const expired = newToken();
    await db.query("INSERT INTO customer_email_tokens(token_hash,email,purpose,expires_at) VALUES($1,$2,'register',now()-interval '1 second')", [hashToken(expired), unknown]);
    assert.equal(await redeemCustomerAccess(expired, 'register'), undefined);
    assert.deepEqual(await (await post('/account/check-link', { token: expired, purpose: 'register' })).json(), { valid: false });
    assert.equal((await db.query('SELECT 1 FROM customer_accounts WHERE email=$1', [unknown])).rowCount, 0);
    assert.equal(await redeemCustomerAccess(newToken(), 'register'), undefined);
  } finally { await cleanup([email, unknown]); }
});

test('customer HTTP endpoints reject foreign/missing origins, oversized forms and forged sessions', async () => {
  for (const route of ['/account/request', '/account/verify', '/account/check-link', '/account/download', '/account/logout']) {
    assert.equal((await post(route, {}, '', 'https://foreign.invalid')).status, 403);
    assert.equal((await fetch(base + route, { method: 'POST', redirect: 'manual' })).status, 403);
  }
  assert.equal((await post('/account/request', { purpose: 'admin', email: 'test@example.invalid' })).status, 400);
  const huge = await post('/account/request', { purpose: 'register', email: 'x'.repeat(9000) });
  assert.equal(huge.status, 303); assert.ok(huge.headers.get('location')?.includes('message=unavailable'));
  assert.equal((await fetch(base + '/account', { headers: { Cookie: `${CUSTOMER_COOKIE}=${newToken()}` }, redirect: 'manual' })).status, 307);
  const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
    const request = http.get(base + '/account', { headers: { Host: 'untrusted.invalid:3000' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  assert.equal(hostStatus, 404);
});
