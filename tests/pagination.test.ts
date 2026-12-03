import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageOf, parsePage } from '../lib/pagination';
test('pagination rejects malformed, negative and excessive page offsets', () => {
  assert.equal(parsePage('2'), 2); assert.equal(parsePage(3), 3);
  for (const value of [undefined, ['2'], '0', '-1', '1.5', '1e3', '10001', 10001, Infinity, '2; DROP TABLE photos']) assert.equal(parsePage(value), 1);
});
test('pagination exposes a next page without returning the look-ahead record', () => {
  assert.deepEqual(pageOf(['a', 'b', 'c'], 1, 2), { items: ['a', 'b'], page: 1, hasNext: true });
  assert.deepEqual(pageOf(['c'], 2, 2), { items: ['c'], page: 2, hasNext: false });
});
