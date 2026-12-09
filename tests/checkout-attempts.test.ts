import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readCheckoutAttempts, selectCheckoutAttempt } from '../lib/checkout-attempts';

test('switching licence and back reuses its checkout after a lost response and across tabs', () => {
  const personal = 'a'.repeat(64), commercial = 'b'.repeat(64), now = Date.now();
  const first = selectCheckoutAttempt({}, personal, now, randomUUID);
  const otherTab = readCheckoutAttempts(JSON.stringify(first.attempts), now + 1);
  const other = selectCheckoutAttempt(otherTab, commercial, now + 1, randomUUID);
  const reloaded = readCheckoutAttempts(JSON.stringify(other.attempts), now + 2);
  const retry = selectCheckoutAttempt(reloaded, personal, now + 2, randomUUID);
  assert.equal(retry.id, first.id);
  assert.notEqual(other.id, retry.id);
  const restart = selectCheckoutAttempt(retry.attempts, personal, now + 3, randomUUID, first.id);
  assert.notEqual(restart.id, first.id);
  assert.equal(selectCheckoutAttempt(restart.attempts, personal, now + 4, randomUUID, first.id).id, restart.id);
});

test('a saved checkout from before the upgrade can still resume', () => {
  const selection = 'c'.repeat(64), id = randomUUID(), now = Date.now();
  const attempts = readCheckoutAttempts(JSON.stringify({ id, selection }), now);
  assert.equal(selectCheckoutAttempt(attempts, selection, now, randomUUID).id, id);
});
