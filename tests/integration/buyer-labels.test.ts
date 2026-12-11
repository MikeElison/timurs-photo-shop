import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { prices } from '../../lib/photos';
import { db } from '../../lib/db';
import { fulfilSession } from '../../lib/orders';
import { hashToken, newToken } from '../../lib/security';

after(() => db.end());

test('migration corrects historical guest labels without applying later registration to earlier sales', async () => {
  const migration = await readFile(new URL('../../db/migrations/020_checkout_rejections_and_buyer_labels.sql', import.meta.url), 'utf8');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA buyer_upgrade_test;
      SET LOCAL search_path TO buyer_upgrade_test;
      CREATE TABLE customer_accounts(email text PRIMARY KEY, verified_at timestamptz NOT NULL);
      CREATE TABLE orders(id integer PRIMARY KEY,email text,status text,paid_at timestamptz,buyer_label text,
        stripe_session_id text,payment_checked_at timestamptz,checkout_verified_email boolean);
      INSERT INTO customer_accounts VALUES('buyer@example.invalid','2026-12-02T00:00Z');
      INSERT INTO orders VALUES
        (1,'buyer@example.invalid','paid','2026-12-01T00:00Z','first_registered',NULL,NULL,true),
        (2,'buyer@example.invalid','paid','2026-12-03T00:00Z','returning_registered',NULL,NULL,true),
        (3,'guest@example.invalid','paid','2026-12-03T00:00Z','first_registered',NULL,NULL,true),
        (4,'guest@example.invalid','pending',NULL,NULL,NULL,NULL,true);`);
    await client.query(migration);
    const labels = async () => (await client.query('SELECT buyer_label FROM orders ORDER BY id')).rows.map(row => row.buyer_label);
    assert.deepEqual(await labels(), ['first_guest', 'returning_registered', 'first_guest', null]);
    // An older fulfilment worker can still try to write the former guest label during deployment.
    await client.query("UPDATE orders SET status='paid',paid_at='2026-12-04T00:00Z',buyer_label='returning_registered' WHERE id=4");
    assert.deepEqual(await labels(), ['first_guest', 'returning_registered', 'first_guest', 'returning_guest']);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('buyer labels survive later registration, concurrent sales count once, and admin export honours filters', async () => {
  const photo = randomUUID(), search = randomUUID();
  const guest = `guest-${search}@example.invalid`, registered = `account-${search}@example.invalid`;
  const admin = `admin-${search}@example.invalid`;
  const session = newToken();
  const cookie = `timurs_admin=${session}`;
  const createOrder = async (email: string, title: string) => {
    const id = randomUUID();
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,photo_collection,licence,licence_terms,currency,amount)
      VALUES($1,$2,$3,$4,'Buyer tests','personal','Test licence','GBP',150)`, [id, photo, email, title]);
    return { id, payment: { id: 'cs_test_' + id, livemode: false, mode: 'payment' as const, payment_status: 'paid' as const,
      metadata: { order_id: id }, amount_total: 150, currency: 'gbp', client_reference_id: id } };
  };
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [admin]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(session), admin]);
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES($1,'Buyer tests','Tests','Fixture',800,600,$2)", [photo, prices]);
    const first = await createOrder(guest, '="Formula, title"');
    const second = await createOrder(guest, 'Returning guest fixture');
    await Promise.all([fulfilSession(first.payment), fulfilSession(second.payment)]);
    const guestTypes = (await db.query('SELECT buyer_label FROM orders WHERE email=$1 ORDER BY buyer_label', [guest])).rows;
    assert.deepEqual(guestTypes.map(row => row.buyer_label), ['first_guest', 'returning_guest']);
    const firstGuest = (await db.query("SELECT id,photo_title FROM orders WHERE email=$1 AND buyer_label='first_guest'", [guest])).rows[0];
    // An archived earlier sale still counts towards this buyer's history.
    await db.query('UPDATE orders SET archived_at=now() WHERE email=$1', [guest]);
    await db.query('INSERT INTO customer_accounts(email) VALUES($1),($2)', [guest, registered]);
    await Promise.all([fulfilSession(first.payment), fulfilSession(second.payment)]);
    assert.deepEqual((await db.query('SELECT buyer_label FROM orders WHERE email=$1 ORDER BY buyer_label', [guest])).rows, guestTypes);
    const later = await createOrder(guest, 'Returning after registration');
    const newAccount = await createOrder(registered, 'New registered fixture');
    await Promise.all([fulfilSession(later.payment), fulfilSession(newAccount.payment)]);
    const types = (await db.query('SELECT buyer_label FROM orders WHERE id=ANY($1::uuid[]) ORDER BY buyer_label', [[later.id, newAccount.id]])).rows;
    assert.deepEqual(types.map(row => row.buyer_label), ['first_registered', 'returning_registered']);
    await db.query('UPDATE orders SET archived_at=NULL WHERE id=$1', [firstGuest.id]);
    const pending = await createOrder(guest, 'Unpaid fixture');

    const filter = new URLSearchParams({ buyer: 'first_guest', q: guest }).toString();
    const page = await fetch(`${testOrigin}/admin/orders?${filter}`, { headers: { Cookie: cookie } });
    const orders = await page.text();
    assert.match(orders, /Download matching orders \(CSV\)/);
    assert.ok(orders.includes(firstGuest.id));
    assert.doesNotMatch(orders, /Returning after registration|Unpaid fixture/);
    const outbox = await (await fetch(testOrigin + '/admin/mail', { headers: { Cookie: cookie } })).text();
    assert.ok(outbox.replaceAll('<!-- -->', '').includes('Buyer type: New guest'), 'Outbox should show the new guest label');
    assert.ok(outbox.replaceAll('<!-- -->', '').includes('Buyer type: Returning registered buyer'), 'Outbox should show the returning registered label');
    const exportURL = testOrigin + '/admin/orders/export?' + filter;
    assert.equal((await fetch(exportURL, { redirect: 'manual' })).status, 307);
    const result = await fetch(exportURL, { headers: { Cookie: cookie } });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'private, no-store');
    assert.match(result.headers.get('content-disposition') ?? '', /\.csv/);
    const rows = await result.text();
    assert.match(rows, /Buyer email,Buyer type/);
    assert.match(rows, /"New guest"/);
    assert.ok(rows.includes(firstGuest.id));
    assert.ok(!rows.includes(later.id) && !rows.includes(pending.id));
    assert.equal(rows.trimEnd().split('\r\n').length, 2);
    await db.query('UPDATE orders SET archived_at=NULL WHERE id=$1', [first.id]);
    const formula = await (await fetch(testOrigin + '/admin/orders/export?q=' + first.id, { headers: { Cookie: cookie } })).text();
    assert.match(formula, /"'=""Formula, title"""/);
  } finally {
    await db.query('DELETE FROM email_outbox WHERE recipient=ANY($1::text[])', [[guest, registered]]);
    await db.query('DELETE FROM orders WHERE photo_id=$1', [photo]);
    await db.query('DELETE FROM photos WHERE id=$1', [photo]);
    await db.query('DELETE FROM customer_accounts WHERE email=ANY($1::text[])', [[guest, registered]]);
    await db.query('DELETE FROM administrators WHERE email=$1', [admin]);
  }
});

test('CSV export returns all matching orders even beyond the first page and preserves timestamp precision across batches', async () => {
  const photo = randomUUID(), tag = randomUUID(), email = `batch-${tag}@example.invalid`;
  const admin = `admin-${tag}@example.invalid`, session = newToken();
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [admin]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(session), admin]);
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES($1,'Export pages','Tests','Fixture',800,600,$2)", [photo, prices]);
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,created_at)
      SELECT gen_random_uuid(),$1,$2,'Batch ' || n,'personal','Licence','GBP',150,
        date_trunc('second',now()) + (n / 2) * interval '1 microsecond' FROM generate_series(1,205) n`, [photo, email]);
    const response = await fetch(testOrigin + '/admin/orders/export?' + new URLSearchParams({ q: email, page: '2' }), {
      headers: { Cookie: `timurs_admin=${session}` },
    });
    assert.equal(response.status, 200);
    const rows = (await response.text()).trimEnd().split('\r\n').slice(1);
    assert.equal(rows.length, 205);
    assert.equal(new Set(rows.map(row => row.split(',')[0])).size, 205);
  } finally {
    await db.query('DELETE FROM orders WHERE photo_id=$1', [photo]);
    await db.query('DELETE FROM photos WHERE id=$1', [photo]);
    await db.query('DELETE FROM administrators WHERE email=$1', [admin]);
  }
});
