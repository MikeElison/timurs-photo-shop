import { testOrigin } from '../integration/test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium, type Browser } from 'playwright';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { ORDER_PAGE_SIZE } from '../../lib/pagination';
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

test('nonce-protected pages can hydrate and open a private administrator link', async () => {
  const page = await browser.newPage();
  try {
    const url = `${testOrigin}/admin/sign-in#token=${newToken()}`;
    const first = await page.goto(url);
    const policy = first?.headers()['content-security-policy'];
    const nonce = policy?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];
    assert.ok(nonce);
    assert.equal(first?.headers()['x-frame-options'], 'DENY');
    assert.ok(await page.evaluate(expected => [...document.scripts].some(script => script.nonce === expected), nonce));
    await page.getByRole('button', { name: 'Confirm sign-in' }).waitFor();
    const second = await page.reload();
    assert.ok(second?.headers()['content-security-policy']);
    assert.notEqual(second?.headers()['content-security-policy'], policy);
  } finally { await page.close(); }
});

test('the photo form lists .jpeg and saves its original and watermarked preview', async () => {
  const context = await browser.newContext();
  const title = `JPEG upload ${randomUUID()}`;
  try {
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/photos/new`);
    const file = page.getByLabel('Original image');
    const accepted = (await file.getAttribute('accept'))?.split(',');
    assert.ok(accepted?.includes('.jpg') && accepted.includes('.jpeg') && accepted.includes('.png'));

    const original = await sharp({ create: { width: 800, height: 600, channels: 3, background: 'white' } }).jpeg().toBuffer();
    await file.setInputFiles({ name: 'original.jpeg', mimeType: 'application/octet-stream', buffer: original });
    await page.getByLabel('Title', { exact: true }).fill(title);
    await page.getByLabel('Collection', { exact: true }).fill('Tests');
    await page.getByLabel('Description', { exact: true }).fill('Upload fixture');
    await page.getByRole('button', { name: 'Upload and save draft' }).click();
    await page.getByText('Photo uploaded and saved as a draft.', { exact: true }).waitFor();

    const { rows: [draft] } = await db.query('SELECT id, published, original_format, capture_details FROM photos WHERE title=$1', [title]);
    assert.equal(draft.published, false);
    assert.equal(draft.original_format, 'jpeg');
    assert.deepEqual(draft.capture_details.OriginalFilename, { value: 'original.jpeg', visible: false });
    await page.locator('.admin-photo').filter({ hasText: title }).getByText('Original file · JPEG (.jpg)').waitFor();
    const directory = `.local-data/photos/${draft.id}`;
    assert.deepEqual(await readFile(`${directory}/original`), original);
    const preview = await sharp(`${directory}/preview.jpg`).raw().toBuffer();
    assert.ok(preview.some(value => value < 220), 'The watermark must change the white image');
  } finally {
    await context.close();
    const { rows } = await db.query<{ id: string }>('DELETE FROM photos WHERE title=$1 RETURNING id', [title]);
    await Promise.all(rows.map(photo => removePhoto(photo.id)));
  }
});

test('Admin and buyers see the sold RAW specifications and respect hidden fields on older drafts', async () => {
  const photo = randomUUID();
  const context = await browser.newContext({ viewport: { width: 320, height: 760 } });
  const visitor = await browser.newPage({ viewport: { width: 320, height: 760 } });
  const title = 'RAW details ' + photo;
  try {
    await storePhoto(photo, Buffer.from('fixture'), await readFile(`.local-data/photos/${id}/preview.jpg`));
    await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,
      original_format,original_width,original_height,original_bytes,capture_details)
      VALUES($1,$2,'Tests','Test RAW',800,600,$3,'nef',6064,4040,33554432,$4)`,
    [photo, title, prices, { OriginalFilename: { value: 'private.JPEG', visible: false } }]);
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const admin = await context.newPage();
    await admin.goto(testOrigin + '/admin?saved=upload&raw=nef');
    assert.match(await admin.locator('.success').innerText(), /Buyers will receive NEF \(\.nef\)/);
    const card = admin.locator('.admin-photo').filter({ hasText: title });
    await card.getByText('Original file · NEF (.nef)').waitFor();
    await card.getByRole('link', { name: 'Edit ' + title }).click();
    await admin.getByText('Original file and camera details', { exact: true }).click();
    const details = admin.locator('.original-photo-details');
    for (const value of ['6,064 × 4,040 px', 'NEF (.nef)', '32 MiB']) await details.getByText(value, { exact: true }).waitFor();
    assert.equal(await admin.locator('[name=capture-OriginalFilename]').inputValue(), 'private.nef');
    assert.equal(await admin.locator('[name=show-OriginalFilename]').isChecked(), false);
    await admin.locator('[name=status]').selectOption('published');
    await admin.getByRole('button', { name: 'Save changes' }).click();
    await admin.getByText('Saved and published to the gallery.', { exact: true }).waitFor();
    await visitor.goto(`${testOrigin}/photos/photo-${photo}`);
    const specs = visitor.locator('.photo-specification');
    for (const value of ['6,064 × 4,040 px', 'NEF (.nef)', '32 MiB']) await specs.getByText(value, { exact: true }).waitFor();
    assert.doesNotMatch(await visitor.content(), /private\.(?:nef|jpeg)|Preview dimensions/i);
    assert.doesNotMatch(await specs.innerText(), /800 × 600/);
    assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth), 320);
  } finally {
    await context.close();
    await visitor.close();
    await db.query('DELETE FROM photos WHERE id=$1', [photo]);
    await removePhoto(photo);
  }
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

test('Clear search and buyer filter resets Orders results and unsent search text', async () => {
  const context = await browser.newContext();
  try {
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/orders?q=${encodeURIComponent(email)}&buyer=first_guest`);
    await page.getByText('1 matching order', { exact: true }).waitFor();
    const input = page.getByRole('searchbox', { name: 'Order reference or buyer email' });
    await input.fill('unsent@example.invalid');
    await page.getByRole('link', { name: 'Clear search and buyer filter' }).click();
    await page.waitForURL(url => !url.searchParams.has('q') && !url.searchParams.has('buyer'));
    await page.getByText('2 orders', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Returning guest order', exact: true }).waitFor();
    assert.equal(await input.inputValue(), '');
    assert.equal(await page.getByLabel('Buyer type').inputValue(), '');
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

test('Orders supports a direct page jump and fits numbered links at 320px', async () => {
  const pagingBuyer = `pagination-${id}@example.invalid`;
  const context = await browser.newContext({ viewport: { width: 320, height: 720 } });
  try {
    const ids = Array.from({ length: ORDER_PAGE_SIZE * 6 + 1 }, () => randomUUID());
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,buyer_label)
      SELECT id,$2,$3,'Paged browser order','personal','Test','GBP',150,'paid',now(),'returning_guest' FROM unnest($1::uuid[]) AS id`,
    [ids, id, pagingBuyer]);
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/orders?q=${encodeURIComponent(pagingBuyer)}&buyer=returning_guest`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const pagination = page.getByRole('navigation', { name: 'Pagination', exact: true });
    await pagination.getByText('Page 1 of 7', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    const last = pagination.getByRole('link', { name: 'Page 7', exact: true });
    await last.focus();
    await last.press('Enter');
    await pagination.getByText('Page 7 of 7', { exact: true }).waitFor();
    assert.equal(await last.getAttribute('aria-current'), 'page');
    const query = new URL(page.url()).searchParams;
    assert.equal(query.get('q'), pagingBuyer);
    assert.equal(query.get('buyer'), 'returning_guest');
    assert.equal(query.get('page'), '7');
    assert.equal(await pagination.getByRole('link', { name: /Next page/ }).count(), 0);
    query.set('page', '8');
    await page.goto(`${testOrigin}/admin/orders?${query}`);
    await page.waitForURL(url => url.searchParams.get('page') === '7');
    await pagination.getByText('Page 7 of 7', { exact: true }).waitFor();
  } finally {
    await context.close();
    await db.query('DELETE FROM orders WHERE email=$1', [pagingBuyer]);
  }
});

test('Orders keeps Started and Paid together as the card wraps', async () => {
  const context = await browser.newContext();
  try {
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(`${testOrigin}/admin/orders?q=${guestOrder}`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const dates = page.locator('article dl').filter({ hasText: 'Started' });
    assert.deepEqual(await dates.locator('dt').allTextContents(), ['Started', 'Paid']);
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const [started, paid] = await Promise.all([
        dates.getByText('Started', { exact: true }).boundingBox(), dates.getByText('Paid', { exact: true }).boundingBox(),
      ]);
      assert.ok(started && paid);
      if (width === 320 && paid.y > started.y) assert.equal(paid.x, started.x);
      else {
        assert.equal(paid.y, started.y, `Both dates should share a row at ${width}px`);
        assert.ok(paid.x > started.x);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  } finally { await context.close(); }
});

test('Clear search resets both the email outbox results and unsent text', async () => {
  const messageId = randomUUID();
  const recipient = 'outbox-search-check@example.invalid';
  const context = await browser.newContext();
  try {
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,delivered_at)
      VALUES($1,$2,$3,'Outbox browser check','Test',now())`, [messageId, messageId, recipient]);
    await context.addCookies([{ name: 'timurs_admin', value: adminSession, url: testOrigin }]);
    const page = await context.newPage();
    await page.goto(testOrigin + '/admin/mail');
    await page.getByRole('heading', { name: 'Worker status', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Administration' }).getByText('Worker needs attention', { exact: true }).waitFor();
    const input = page.getByRole('searchbox', { name: 'Recipient email' });
    await input.fill(recipient);
    await input.press('Enter');
    await page.getByText('1 matching email', { exact: true }).waitFor();
    await input.fill('unsent@example.invalid');
    await page.getByRole('link', { name: 'Clear search', exact: true }).click();
    await page.waitForURL(url => !url.searchParams.has('q'));
    await page.getByText('1 email', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), '');
  } finally {
    await context.close();
    await db.query('DELETE FROM email_outbox WHERE id=$1', [messageId]);
  }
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
