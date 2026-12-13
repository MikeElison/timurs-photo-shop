import { test } from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { hashToken,newToken,validToken,normalizeEmail,shopHeaders,hasStagingAccess } from '../lib/security';
import { stagingAccess, stagingDatabase } from '../scripts/staging-config.mjs';
import { stripeConfigured,stripeClient } from '../lib/stripe';
import nextConfig from '../next.config';
import { shopContentPolicy } from '../lib/browser-security';
test('email matching trims surrounding spaces without merging aliases or embedded whitespace',()=>{
 assert.equal(normalizeEmail('  Buyer@Example.com  '),'buyer@example.com');
 assert.notEqual(normalizeEmail('buyer+photo@example.com'),normalizeEmail('buyer@example.com'));
 assert.throws(()=>normalizeEmail('buy er@example.com'));
});
test('opaque tokens have 256 bits and hashes do not reveal the token',()=>{const token=newToken();assert.equal(validToken(token),true);assert.notEqual(hashToken(token),token);assert.equal(validToken('../original'),false);assert.equal(new Set(Array.from({length:100},newToken)).size,100);});
test('emails and same-origin checks reject invalid input',()=>{assert.equal(normalizeEmail('Admin@Example.com'),'admin@example.com');for(const email of ['bad','x@example.com\r\nBcc: other@example.com',null])assert.throws(()=>normalizeEmail(email));assert.equal(shopHeaders(new Headers({host:'127.0.0.1:3000',origin:'http://attacker.example'}),true),false);assert.equal(shopHeaders(new Headers({host:'127.0.0.1:3000'}),true),false);assert.equal(shopHeaders(new Headers({host:'127.0.0.1:3000',origin:'http://127.0.0.1:3000'}),true),true);});
test('Stripe live keys are rejected and no API request is made',()=>{const before=process.env.STRIPE_SECRET_KEY;try{process.env.STRIPE_SECRET_KEY='sk_live_forbidden';assert.equal(stripeConfigured(),false);assert.throws(stripeClient);}finally{if(before===undefined)delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=before;}});
test('Stripe SDK verifies raw signatures and rejects tampering',()=>{const stripe=new Stripe('sk_test_synthetic');const payload=JSON.stringify({id:'evt_synthetic',object:'event',type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_synthetic'}}});const secret='whsec_synthetic';const header=stripe.webhooks.generateTestHeaderString({payload,secret});assert.equal(stripe.webhooks.constructEvent(payload,header,secret).id,'evt_synthetic');assert.throws(()=>stripe.webhooks.constructEvent(payload+' ',header,secret));assert.throws(()=>stripe.webhooks.constructEvent(payload,header,'whsec_other'));});

test('staging requires explicit activation, HTTPS and a strong access password', () => {
 const stage = { STAGING_MODE: '1', APP_URL: 'https://stage.example.com', STAGING_ACCESS_PASSWORD: 'a'.repeat(64) };
 assert.equal(stagingAccess(stage)?.host, 'stage.example.com');
 assert.equal(stagingAccess({ ...stage, STAGING_MODE: '0' }), undefined);
 assert.equal(stagingAccess({ ...stage, APP_URL: 'http://stage.example.com' }), undefined);
 assert.equal(stagingAccess({ ...stage, APP_URL: 'https://user:pass@stage.example.com/path' }), undefined);
 assert.equal(stagingAccess({ ...stage, STAGING_ACCESS_PASSWORD: 'weak' }), undefined);
});

test('staging database config verifies TLS and rejects URL options that could weaken it', () => {
 const base = 'postgresql://fixture:password@db.example.com/staging';
 const env = { STAGING_MODE: '1', DATABASE_URL: base + '?sslmode=require' };
 const config = stagingDatabase(env);
 assert.equal(config.connectionString, base);
 assert.equal(config.ssl.rejectUnauthorized, true);
 for (const suffix of ['?sslmode=no-verify', '?sslmode=disable', '?sslrootcert=/tmp/ca', '?host=other.example']) {
  assert.throws(() => stagingDatabase({ ...env, DATABASE_URL: base + suffix }), /staging PostgreSQL URL/);
 }
 assert.throws(() => stagingDatabase({ DATABASE_URL: base }), /STAGING_MODE/);
});

test('staging browser access checks the complete Basic credential', () => {
 const names = ['STAGING_MODE', 'APP_URL', 'STAGING_ACCESS_PASSWORD'] as const;
 const previous = names.map(name => process.env[name]);
 const password = 'a'.repeat(64);
 try {
  Object.assign(process.env, { STAGING_MODE: '1', APP_URL: 'https://stage.example.com', STAGING_ACCESS_PASSWORD: password });
  assert.equal(hasStagingAccess(new Headers()), false);
  assert.equal(hasStagingAccess(new Headers({ Authorization: `Basic ${Buffer.from(`other:${password}`).toString('base64')}` })), false);
  assert.equal(hasStagingAccess(new Headers({ Authorization: `Basic ${Buffer.from(`staging:${password}`).toString('base64')}` })), true);
 } finally {
  names.forEach((name, index) => {
   const value = previous[index];
   if (value === undefined) delete process.env[name];
   else process.env[name] = value;
  });
 }
});

test('small form parser bounds chunked bodies before parsing',async()=>{
 const { smallForm }=await import('../lib/http-form');
 const form=await smallForm(new Request('http://127.0.0.1:3000/auth/verify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'token=example'}));assert.equal(form.get('token'),'example');
 await assert.rejects(smallForm(new Request('http://127.0.0.1:3000/auth/verify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'token='+ 'x'.repeat(9000)})),/too large/);
});

test('development request logs omit URLs that can contain searched email addresses or download credentials', () => {
 const requests = nextConfig.logging && nextConfig.logging.incomingRequests;
 assert.ok(requests && typeof requests === 'object');
 const ignored = (url: string) => requests.ignore?.some(pattern => pattern.test(url)) ?? false;
 for (const path of ['/admin/mail', '/admin/orders', '/admin/orders/export']) {
  assert.equal(ignored(path + '?q=buyer%40example.invalid&page=2'), true);
 }
 assert.equal(ignored('/admin/mail'), false);
 assert.equal(ignored('/admin/mail/status'), false);
 assert.equal(ignored('/downloads/' + newToken()), true);
 assert.equal(ignored('/api/downloads/' + newToken()), true);
});

test('HTTPS browser policy limits scripts and lets direct uploads reach the configured S3 region', () => {
 const header = shopContentPolicy('fixture-nonce', { NODE_ENV: 'production', PHOTO_STORAGE: 's3', S3_REGION: 'eu-west-2' });
 assert.match(header, /script-src 'self' 'nonce-fixture-nonce' 'strict-dynamic'/);
 assert.match(header, /frame-ancestors 'none'/);
 assert.match(header, /connect-src 'self' https:\/\/s3\.eu-west-2\.amazonaws\.com/);
 assert.doesNotMatch(header, /unsafe-inline|unsafe-eval/);
});
