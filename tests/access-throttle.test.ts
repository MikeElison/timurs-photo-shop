import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessRequestLimit } from '../lib/access-throttle';
import { accessSourceHash } from '../lib/access-source';

test('account-link traffic leaves purchase recovery capacity and one trusted source has its own budget', () => {
  const time = 9_000_000;
  const requests = Array.from({ length: 60 }, (_, n) => ({ emailHash: 'account-' + n, createdAt: time - 120_000 }));
  assert.equal(accessRequestLimit(requests, 'guest', time, { scope: 'recovery' }), undefined);
  const source = Array.from({ length: 20 }, (_, n) => ({ emailHash: 'account-' + n, createdAt: time - 120_000, sourceHash: 'source-a' }));
  assert.equal(accessRequestLimit(source, 'another', time, { sourceHash: 'source-a' })?.limit, 'source');
  assert.equal(accessRequestLimit(source, 'another', time, { sourceHash: 'source-b' }), undefined);
});

test('a configured Render ingress uses a keyed visitor identity and ignores forwarded lists', () => {
  const env = { STAGING_MODE: '1', TRUST_RENDER_CLIENT_IP: '1', ACCESS_RATE_LIMIT_KEY: 'b'.repeat(64) };
  const first = new Headers({ 'CF-Connecting-IP': '2001:db8::1', 'X-Forwarded-For': '192.0.2.1' });
  const equivalent = new Headers({ 'CF-Connecting-IP': '2001:0db8:0:0:0:0:0:1', 'X-Forwarded-For': '192.0.2.2' });
  assert.equal(accessSourceHash(first, {}), undefined);
  assert.match(accessSourceHash(first, env) ?? '', /^[a-f0-9]{64}$/);
  assert.equal(accessSourceHash(first, env), accessSourceHash(equivalent, env));
  assert.notEqual(accessSourceHash(first, env), accessSourceHash(new Headers(), env));
  assert.equal(accessSourceHash(new Headers(), env), accessSourceHash(new Headers({ 'X-Forwarded-For': '192.0.2.2' }), env));
});
const now = Date.parse('2026-12-03T12:00:00Z');
test('email cooldown ends at 30 seconds, and other addresses do not restart it', () => {
  assert.deepEqual(accessRequestLimit([{ emailHash: 'buyer', createdAt: now - 29_000 }], 'buyer', now), { retryAt: now + 1000, limit: 'cooldown' });
  assert.equal(accessRequestLimit([{ emailHash: 'buyer', createdAt: now - 30_000 }, { emailHash: 'other', createdAt: now }], 'buyer', now), undefined);
});
test('hourly wait uses the oldest of the five latest matching requests and ignores expired records', () => {
  const recent = [60, 120, 180, 240, 300].map(seconds => ({ emailHash: 'buyer', createdAt: now - seconds * 1000 }));
  assert.deepEqual(accessRequestLimit(recent, 'buyer', now), { retryAt: now + 3300_000, limit: 'hourly' });
  assert.equal(accessRequestLimit(recent.map(row => ({ ...row, createdAt: row.createdAt - 3600_000 })), 'buyer', now), undefined);
});
test('the latest-expiring constraint determines the real wait across global and address limits', () => {
  const global = Array.from({ length: 60 }, (_, index) => ({ emailHash: `other-${index}`, createdAt: now - 600_000 }));
  assert.deepEqual(accessRequestLimit(global, 'buyer', now), { retryAt: now + 3000_000, limit: 'global' });
  const matching = Array.from({ length: 5 }, () => ({ emailHash: 'buyer', createdAt: now - 60_000 }));
  assert.deepEqual(accessRequestLimit([...global, ...matching], 'buyer', now), { retryAt: now + 3540_000, limit: 'hourly' });
});
