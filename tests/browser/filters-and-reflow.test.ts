import { testOrigin } from '../integration/test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { removePhoto, storePhoto } from '../../lib/photo-storage';
import { prices } from '../../lib/photos';
import { hashToken, newToken } from '../../lib/security';

const id = randomUUID();
const guestOrder = randomUUID(), returningOrder = randomUUID();
const email = `browser-${id}@example.invalid`, adminSession = newToken();
const copyright = 'Copyright' + 'LongUnbrokenValue'.repeat(10);
let browser: Browser;

before(async () => {
  const preview = await sharp({ create: { width: 800, height: 600, channels: 3, background: 'teal' } }).jpeg().toBuffer();
  await storePhoto(id, preview, preview);
  await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,published,capture_details)
    VALUES($1,'Browser fixture','Tests','Fixture',800,600,$2,true,$3)`,
  [id, prices, { Copyright: { value: copyright, visible: true }, SerialNumber: { value: 'private fixture serial', visible: false } }]);
  await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,buyer_label)
    VALUES($1,$3,$4,'First guest order','personal','Test','GBP',150,'paid',now(),'first_guest'),
          ($2,$3,$4,'Returning guest order','personal','Test','GBP',150,'paid',now(),'returning_guest')`,
  [guestOrder, returningOrder, id, email]);
  await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
  await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(adminSession), email]);
  browser = await chromium.launch();
});

after(async () => {
  try {
    await browser?.close();
    await db.query('DELETE FROM orders WHERE photo_id=$1', [id]);
    await db.query('DELETE FROM photos WHERE id=$1', [id]);
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
    await removePhoto(id);
  } finally { await db.end(); }
});

test('selecting a buyer type immediately filters Orders', async () => {
  const context = await browser.newContext();
  try {
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/orders?q=${encodeURIComponent(email)}`);
    await page.getByRole('heading', { name: 'Returning guest order', exact: true }).waitFor();
    await page.getByLabel('Buyer type').selectOption('first_guest');
    await page.waitForURL(url => url.searchParams.get('buyer') === 'first_guest' && url.searchParams.get('q') === email);
    await page.getByRole('heading', { name: 'First guest order', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Returning guest order', exact: true }).count(), 0);
  } finally { await context.close(); }
});

test('CSV uses the visible selection even before submitting the filter and with JavaScript disabled', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/orders`);
    await page.getByRole('searchbox', { name: 'Order reference or buyer email' }).fill(email);
    await page.getByLabel('Buyer type').selectOption('first_guest');
    assert.equal(new URL(page.url()).searchParams.has('buyer'), false);
    const receiving = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download matching orders (CSV)' }).click();
    const download = await receiving;
    const query = new URL(download.url()).searchParams;
    assert.equal(query.get('buyer'), 'first_guest');
    assert.equal(query.get('q'), email);
    const csv = await readFile(await download.path(), 'utf8');
    assert.ok(csv.includes(guestOrder));
    assert.ok(!csv.includes(returningOrder));
    assert.equal(csv.trimEnd().split('\r\n').length, 2);
  } finally { await context.close(); }
});

test('a 320px photo page wraps a long public metadata value without exposing hidden metadata', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  try {
    await page.goto(`${testOrigin}/photos/photo-${id}`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const value = page.getByText(copyright, { exact: true });
    assert.equal(await value.textContent(), copyright);
    assert.equal(await page.getByText('private fixture serial', { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.equal(await value.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  } finally { await page.close(); }
});
