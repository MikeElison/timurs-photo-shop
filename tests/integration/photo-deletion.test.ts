import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { db } from '../../lib/db';
import { deleteUnsoldPhoto } from '../../lib/photo-deletion';
import { readOriginal, removePhoto, storePhoto } from '../../lib/photo-storage';
import { savePhotoDraft } from '../../lib/photo-upload';
import { prices } from '../../lib/photos';
import { hashToken, newToken } from '../../lib/security';
import { objectClient, uploadStorage } from '../../lib/object-storage';

after(() => db.end());

test('permanent deletion protects sold and unresolved photos and removes an unsold draft and every local variant', async () => {
  const contact = `delete-${randomUUID()}@example.invalid`;
  const session = newToken();
  const cookie = `timurs_admin=${session}`;
  const attempt = randomUUID();
  const fixtures = [
    { id: randomUUID(), title: 'Never sold', status: 'expired' },
    { id: randomUUID(), title: 'Already sold', status: 'paid' },
    { id: randomUUID(), title: 'Unresolved checkout', status: 'checkout_failed' },
    { id: randomUUID(), title: 'Published unsold', status: null },
  ];
  const [unsold, sold, unresolved, published] = fixtures;
  const original = Buffer.from('original fixture bytes');
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [contact]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(session), contact]);
    for (const photo of fixtures) {
      await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,responsive_preview,published,upload_attempt_id,upload_fingerprint)
        VALUES($1,$2,'Tests','Delete fixture',1200,800,$3,true,$4,$5,$6)`,
      [photo.id, photo.title, prices, photo === published, photo === unsold ? attempt : null, photo === unsold ? 'a'.repeat(64) : null]);
      await storePhoto(photo.id, original, Buffer.from('preview'), undefined, { 480: Buffer.from('small'), 960: Buffer.from('medium') });
      if (photo.status) await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,
         status,stripe_session_id,payment_checked_at)
         VALUES($1,$2,$3,$4,'personal','Test licence','GBP',150,$5,$6,now())`,
      [randomUUID(), photo.id, contact, photo.title, photo.status, 'cs_test_' + randomUUID()]);
    }
    const form = (id: string, revision = '1', confirmed = 'yes') => new URLSearchParams({ photoId: id, revision, confirmed, q: 'Never', visibility: 'draft' });
    const send = (id: string, options: { revision?: string; confirmed?: string; origin?: string; signedOut?: boolean } = {}) =>
      fetch(testOrigin + '/admin/photos/delete', { method: 'POST', redirect: 'manual',
        headers: { Origin: options.origin ?? testOrigin, ...(options.signedOut ? {} : { Cookie: cookie }) },
        body: form(id, options.revision, options.confirmed),
      });
    const page = await fetch(`${testOrigin}/admin/photos/${unsold.id}/delete`, { headers: { Cookie: cookie } });
    assert.match(await page.text(), /Delete photo permanently/);
    assert.equal((await send(unsold.id, { signedOut: true })).status, 307);
    assert.equal((await send(unsold.id, { origin: 'https://elsewhere.example' })).status, 404);
    assert.equal((await send(unsold.id, { confirmed: '' })).status, 400);
    assert.match((await send(unsold.id, { revision: '2' })).headers.get('location') ?? '', /deletion=blocked/);

    for (const photo of [sold, unresolved, published]) {
      assert.match((await send(photo.id)).headers.get('location') ?? '', /deletion=blocked/);
      assert.deepEqual(Buffer.from(await new Response((await readOriginal(photo.id)).body).arrayBuffer()), original);
    }
    const deleted = await send(unsold.id);
    assert.equal(deleted.status, 303);
    const redirect = new URL(deleted.headers.get('location')!);
    assert.equal(redirect.pathname, '/admin');
    assert.equal(redirect.searchParams.get('deletion'), 'done');
    assert.equal(redirect.searchParams.get('q'), 'Never');
    assert.equal((await db.query('SELECT id FROM photos WHERE id=$1', [unsold.id])).rowCount, 0);
    const expired = (await db.query('SELECT status,photo_id FROM orders WHERE email=$1 AND photo_title=$2', [contact, unsold.title])).rows[0];
    assert.deepEqual(expired, { status: 'expired', photo_id: null });
    await assert.rejects(access('.local-data/photos/' + unsold.id), { code:'ENOENT' });
    assert.equal((await fetch(`${testOrigin}/previews/${unsold.id}`, { headers: { Cookie: cookie } })).status, 404);
    assert.equal(await savePhotoDraft(attempt, {
      title: 'Never sold', collection: 'Tests', description: 'Delete fixture', imageDescription: null, prices,
    }, original), 'retired');
    assert.equal(await deleteUnsoldPhoto(unsold.id, 2), 'blocked');
  } finally {
    await db.query('DELETE FROM orders WHERE email=$1', [contact]);
    await db.query('DELETE FROM photos WHERE id=ANY($1::uuid[])', [fixtures.map(photo => photo.id)]);
    await db.query('DELETE FROM deleted_photo_upload_attempts WHERE attempt_id=$1', [attempt]);
    await db.query('DELETE FROM administrators WHERE email=$1', [contact]);
    await Promise.all(fixtures.map(photo => removePhoto(photo.id)));
  }
});

test('versioned S3 deletion is scoped to one photo and recovers from a partial storage failure', async () => {
  const savedEnv = { ...process.env };
  const id = randomUUID(), bucket = 'deletion-fixture-bucket';
  const sibling = 'photos/' + randomUUID() + '/' + randomUUID() + '/original';
  const uploads: string[] = [];
  let prefix = '';
  let allowDelete = false;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    if (url.searchParams.has('versioning')) {
      return response.writeHead(200, { 'Content-Type': 'application/xml' }).end('<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>');
    }
    if (url.searchParams.has('versions')) {
      assert.equal(url.searchParams.get('prefix'), prefix);
      const secondPage = url.searchParams.has('key-marker');
      const items = secondPage
        ? `<DeleteMarker><Key>${prefix}preview.jpg</Key><VersionId>marker</VersionId></DeleteMarker><Version><Key>${sibling}</Key><VersionId>other</VersionId></Version>`
        : `<NextKeyMarker>${prefix}original</NextKeyMarker><NextVersionIdMarker>older</NextVersionIdMarker>
           <Version><Key>${prefix}original</Key><VersionId>older</VersionId></Version>`;
      return response.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<ListVersionsResult><IsTruncated>${!secondPage}</IsTruncated>${items}</ListVersionsResult>`);
    }
    if (request.method === 'POST' && url.searchParams.has('delete')) {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(Buffer.from(part));
      uploads.push(Buffer.concat(parts).toString());
      const issue = allowDelete ? '' : `<Error><Key>${prefix}original</Key><VersionId>older</VersionId><Code>AccessDenied</Code></Error>`;
      return response.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<DeleteResult>${issue}</DeleteResult>`);
    }
    return response.writeHead(400).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    PHOTO_STORAGE: 's3', S3_REGION: 'eu-west-2', S3_BUCKET: bucket, S3_ACCESS_KEY_ID: 'synthetic',
    S3_SECRET_ACCESS_KEY: 'synthetic', S3_ENDPOINT: 'http://127.0.0.1:' + (server.address() as { port: number }).port,
  });
  try {
    const location = uploadStorage(id);
    assert.equal(location.backend, 's3');
    prefix = location.prefix + '/';
    await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,storage)
      VALUES($1,'Versioned draft','Tests','Fixture',800,600,$2,$3)`, [id, prices, location]);
    assert.equal(await deleteUnsoldPhoto(id, 1), 'retry');
    const pending = (await db.query('SELECT published,revision,deletion_requested_at FROM photos WHERE id=$1', [id])).rows[0];
    assert.equal(pending.published, false);
    assert.ok(pending.deletion_requested_at);
    allowDelete = true;
    assert.equal(await deleteUnsoldPhoto(id, pending.revision), 'done');
    assert.equal((await db.query('SELECT id FROM photos WHERE id=$1', [id])).rowCount, 0);
    assert.equal(uploads.length, 2);
    for (const body of uploads) {
      assert.ok(body.includes(`<Key>${prefix}original</Key><VersionId>older</VersionId>`));
      assert.ok(body.includes(`<Key>${prefix}preview.jpg</Key><VersionId>marker</VersionId>`));
      assert.ok(!body.includes(sibling));
    }
  } finally {
    await db.query('DELETE FROM photos WHERE id=$1', [id]);
    objectClient().destroy();
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
