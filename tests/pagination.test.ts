import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageCount, pageNumbers, pageOf, parsePage } from '../lib/pagination';
test('pagination rejects malformed, negative and excessive page offsets', () => {
  assert.equal(parsePage('2'), 2); assert.equal(parsePage(3), 3);
  for (const value of [undefined, ['2'], '0', '-1', '1.5', '1e3', '10001', 10001, Infinity, '2; DROP TABLE photos']) assert.equal(parsePage(value), 1);
});
test('pagination exposes a next page without returning the look-ahead record', () => {
  assert.deepEqual(pageOf(['a', 'b', 'c'], 1, 2), { items: ['a', 'b'], page: 1, hasNext: true });
  assert.deepEqual(pageOf(['c'], 2, 2), { items: ['c'], page: 2, hasNext: false });
});

test('page totals handle empty, full and partial pages and respect the URL limit', () => {
  assert.equal(pageCount(0, 10), 1);
  assert.equal(pageCount(10, 10), 1);
  assert.equal(pageCount(11, 10), 2);
  assert.equal(pageCount(110_000, 10), 10_000);
});

test('numbered navigation keeps the first, last, current and adjacent pages visible', () => {
  assert.deepEqual(pageNumbers(1, 2), [1, 2]);
  assert.deepEqual(pageNumbers(1, 12), [1, 2, 'gap', 12]);
  assert.deepEqual(pageNumbers(4, 12), [1, 2, 3, 4, 5, 'gap', 12]);
  assert.deepEqual(pageNumbers(6, 12), [1, 'gap', 5, 6, 7, 'gap', 12]);
  assert.deepEqual(pageNumbers(12, 12), [1, 'gap', 11, 12]);
});
