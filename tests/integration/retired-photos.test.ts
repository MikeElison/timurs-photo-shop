import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { db } from '../../lib/db';
import { prices } from '../../lib/photos';
import { fulfilSession } from '../../lib/orders';

after(() => db.end());

test('a reset blocks unresolved checkouts and late payment on a retired test photo gets an accurate receipt', async () => {
  const photoId = randomUUID(), orderId = randomUUID(), attempt = randomUUID(), replacement = randomUUID();
  const email = 'retired-' + randomUUID() + '@example.invalid';
  const stripeId = 'cs_test_' + randomUUID();
  const reset = (option: string) => spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx',
    'scripts/reset-test-photos.ts', '--local', option], { encoding: 'utf8', timeout: 15000 });
  const checkStatus = async (id: string) => {
    const response = await fetch(testOrigin + '/checkout/status', {
      method: 'POST', headers: { Origin: testOrigin }, body: new URLSearchParams({ attempt: id }),
    });
    return { code: response.status, payload: response.ok ? await response.json() : undefined };
  };

  try {
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices,published) VALUES ($1,'Reset test','Tests','Fixture',640,400,$2,true)", [photoId, prices]);
    await db.query("INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,stripe_session_id,checkout_attempt_id) VALUES ($1,$2,$3,'Reset test','personal','Test licence','GBP',1500,$4,$5)",
      [orderId, photoId, email, stripeId, attempt]);
    assert.deepEqual(await checkStatus(attempt), { code: 200, payload: { status: 'pending' } });
    assert.equal((await checkStatus(randomUUID())).code, 404);

    const blocked = reset('--apply');
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Resolve these test orders/);
    assert.equal((await db.query('SELECT published FROM photos WHERE id=$1', [photoId])).rows[0].published, true);

    // Simulate a previous interrupted removal of a retired photo and a newer upload.
    await db.query("UPDATE photos SET published=false,retired_at=now() WHERE id=$1", [photoId]);
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES ($1,'Replacement','Tests','Fixture',640,400,$2)", [replacement, prices]);
    const resumed = reset('--resume');
    assert.equal(resumed.status, 0, resumed.stderr);
    const { rows: [newPhoto] } = await db.query('SELECT retired_at,files_removed_at FROM photos WHERE id=$1', [replacement]);
    assert.deepEqual(newPhoto, { retired_at: null, files_removed_at: null });

    const session = { id: stripeId, livemode: false, mode: 'payment', payment_status: 'paid',
      metadata: { order_id: orderId }, amount_total: 1500, currency: 'gbp', client_reference_id: orderId } as const;
    await fulfilSession(session);
    await fulfilSession(session);
    assert.deepEqual(await checkStatus(attempt), { code: 200, payload: { status: 'retired' } });
    const { rows: [order] } = await db.query('SELECT status,access_hash,payment_issue FROM orders WHERE id=$1', [orderId]);
    assert.deepEqual(order, { status: 'paid', access_hash: null, payment_issue: 'photo_retired' });
    const mail = await db.query('SELECT body,receipt_order_id FROM email_outbox WHERE recipient=$1', [email]);
    assert.equal(mail.rowCount, 1);
    assert.equal(mail.rows[0].receipt_order_id, orderId);
    assert.match(mail.rows[0].body, /original is unavailable/);
    assert.doesNotMatch(mail.rows[0].body, /#token=/);
  } finally {
    await db.query('DELETE FROM email_outbox WHERE recipient=$1', [email]);
    await db.query('DELETE FROM orders WHERE id=$1', [orderId]);
    await db.query('DELETE FROM photos WHERE id=ANY($1)', [[replacement, photoId]]);
  }
});
