import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessRequestLimit } from '../lib/access-throttle';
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
