import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { stagingAccess } from './staging-config.mjs';

const stage = stagingAccess();
const secret = process.env.STRIPE_WEBHOOK_SECRET;
assert.ok(stage && secret?.startsWith('whsec_'), 'Set the staging origin, access password and sandbox webhook secret.');
const auth = `Basic ${Buffer.from(`staging:${stage.password}`).toString('base64')}`;
const url = path => new URL(path, stage.origin);
const request = (path, options) => fetch(url(path), { redirect: 'manual', signal: AbortSignal.timeout(10000), ...options });

for (const path of ['/', '/photos/quiet-tide', '/previews/quiet-tide.svg', '/admin', '/admin/mail/status', '/account', '/purchases/access', '/downloads/invalid', '/api/downloads/invalid']) {
  const response = await request(path);
  assert.equal(response.status, 401, `Password challenge required for ${path}`);
  assert.match(response.headers.get('www-authenticate') ?? '', /^Basic /);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  await response.body?.cancel();
}

const headers = { Authorization: auth };
const gallery = await request('/', { headers });
assert.equal(gallery.status, 200);
const html = await gallery.text();
assert.match(html, /PRIVATE STAGING/);
assert.match(gallery.headers.get('cache-control') ?? '', /no-store/);
assert.equal(gallery.headers.get('x-frame-options'), 'DENY');
assert.equal(gallery.headers.get('x-content-type-options'), 'nosniff');
assert.match(gallery.headers.get('strict-transport-security') ?? '', /max-age=[1-9]\d+/i);
const policy = gallery.headers.get('content-security-policy');
const nonce = policy?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];
assert.ok(nonce && html.includes(`nonce="${nonce}"`), 'The HTTP security policy must match the nonce on the rendered scripts');
const admin = await request('/admin', { headers });
assert.equal(admin.status, 307);
assert.match(admin.headers.get('location') ?? '', /\/admin\/sign-in$/);
const badOrigin = await request('/api/checkout', { method: 'POST', headers: { ...headers, Origin: 'https://other.example' } });
assert.equal(badOrigin.status, 403);

const webhook = '/api/stripe/webhook';
assert.equal((await request(webhook, { method: 'POST' })).status, 400, 'Missing signature must be rejected');
const stripe = new Stripe('sk_test_smoke');
const payload = JSON.stringify({ id: 'evt_staging_probe', type: 'payment_intent.created', livemode: false });
const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
const body = { method: 'POST', headers: { 'Stripe-Signature': signature, 'Content-Type': 'application/json' } };
assert.equal((await request(webhook, { ...body, body: payload + ' ' })).status, 400, 'An altered body must be rejected');
assert.equal((await request(webhook, { ...body, body: payload })).status, 200, 'A valid no-op sandbox webhook may enter without browser access');
console.log('Staging password gate, admin sign-in boundary, checkout origin and webhook signature checks passed.');
