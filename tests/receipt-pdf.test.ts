import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeReceiptPdf } from '../lib/receipt-pdf';

test('receipt embeds fonts for mixed-script titles and collections', async () => {
  const pdf = await makeReceiptPdf({
    id: '00000000-0000-4000-8000-000000000001',
    photo_title: 'After the rain · 湖畔の雪 · བོད་ཀྱི་རི་བོ།',
    photo_collection: 'سحاب فوق النهر · 河畔风景',
    licence: 'personal',
    licence_terms: 'This test licence permits personal use.',
    amount: 1500,
    currency: 'GBP',
    email: 'buyer@example.invalid',
    paid_at: new Date('2026-12-09T16:00:00Z'),
  });
  const document = pdf.toString('latin1');
  assert.match(document, /^%PDF-/);
  for (const family of ['NotoSans-Regular', 'NotoSansJP-Regular', 'NotoSerifTibetan-Regular', 'NotoSansArabic-Regular']) {
    assert.ok(document.includes(`+${family}`), `Missing receipt font ${family}`);
  }
});
