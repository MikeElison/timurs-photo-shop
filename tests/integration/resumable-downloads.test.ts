import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { after, test } from 'node:test';
import { db } from '../../lib/db';
import { removePhoto, storePhoto } from '../../lib/photo-storage';
import { hashToken, newToken } from '../../lib/security';

after(() => db.end());

function requestFromOtherHost(url: URL) {
  return new Promise<number | undefined>((resolve, reject) => {
    get(url, { headers: { Host: 'other.invalid', Range: 'bytes=0-2' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).once('error', reject);
  });
}

test('a paid browser download resumes with exact bytes and a fixed expiry', async () => {
  const photo = randomUUID(), order = randomUUID(), access = newToken();
  const original = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(2 * 1024 * 1024, 37)]);
  let hash: string;
  const tokenRow = async () => (await db.query<{ started_at: Date | null; expires_at: Date }>(
    'SELECT started_at,expires_at FROM download_tokens WHERE token_hash=$1', [hash],
  )).rows[0];
  try {
    await storePhoto(photo, original, Buffer.from('preview'));
    await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices)
      VALUES($1,'Resume fixture','Tests','Fixture',360,180,'{}')`, [photo]);
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,access_hash,access_expires_at)
      VALUES($1,$2,'resume@example.invalid','Resume fixture','personal','Test','GBP',150,'paid',now(),$3,now()+interval '1 day')`,
    [order, photo, hashToken(access)]);

    const issue = await fetch(`${testOrigin}/purchases/download`, {
      method: 'POST', headers: { Origin: testOrigin }, body: new URLSearchParams({ token: access }), redirect: 'manual',
    });
    assert.equal(issue.status, 303);
    const url = new URL(issue.headers.get('location')!);
    hash = hashToken(url.pathname.split('/').at(-1)!);
    const notStarted = await tokenRow();

    const head = await fetch(url, { method: 'HEAD', headers: { Range: 'bytes=0-2' } });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    assert.equal(head.headers.get('content-length'), String(original.length));
    assert.equal(head.headers.get('content-type'), 'image/png');
    assert.equal(head.headers.get('content-range'), null);
    assert.equal(await head.text(), '');
    const etag = head.headers.get('etag');
    assert.ok(etag && etag.startsWith('"'));

    const beyond = await fetch(url, { headers: { Range: `bytes=${original.length}-` } });
    assert.equal(beyond.status, 416);
    assert.equal(beyond.headers.get('content-range'), `bytes */${original.length}`);
    assert.deepEqual(await tokenRow(), notStarted, 'HEAD and unsatisfiable requests leave the start window untouched');

    const cut = 16;
    const [first, rest] = await Promise.all([
      fetch(url, { headers: { Range: `bytes=0-${cut - 1}`, 'If-Range': etag } }),
      fetch(url, { headers: { Range: `bytes=${cut}-`, 'If-Range': etag } }),
    ]);
    for (const response of [first, rest]) {
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('etag'), etag);
      assert.match(response.headers.get('cache-control') ?? '', /private.*no-store.*no-transform/);
      assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      assert.match(response.headers.get('content-disposition') ?? '', /\.png"$/);
    }
    assert.equal(first.headers.get('content-length'), String(cut));
    assert.equal(first.headers.get('content-range'), `bytes 0-${cut - 1}/${original.length}`);
    assert.equal(rest.headers.get('content-range'), `bytes ${cut}-${original.length - 1}/${original.length}`);
    const parts = await Promise.all([first, rest].map(async response => Buffer.from(await response.arrayBuffer())));
    assert.deepEqual(Buffer.concat(parts), original);
    const started = await tokenRow();
    assert.ok(started.started_at);
    assert.equal(started.expires_at.getTime() - started.started_at.getTime(), 3_600_000);
    assert.ok(started.expires_at > notStarted.expires_at);

    const controller = new AbortController();
    const interrupted = await fetch(url, { signal: controller.signal });
    assert.equal(interrupted.status, 200);
    const reader = interrupted.body!.getReader();
    const { value: received } = await reader.read();
    controller.abort();
    await reader.cancel().catch(() => {});
    assert.ok(received && received.length > 0 && received.length < original.length);
    const resumed = await fetch(url, { headers: { Range: `bytes=${received.length}-`, 'If-Range': etag } });
    assert.equal(resumed.status, 206);
    assert.deepEqual(Buffer.concat([received, Buffer.from(await resumed.arrayBuffer())]), original);

    const tail = await fetch(url, { headers: { Range: 'bytes=-7' } });
    assert.equal(tail.status, 206);
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), original.subarray(-7));
    assert.deepEqual(await tokenRow(), started, 'Resume requests do not renew the window');
    assert.equal(await requestFromOtherHost(url), 404);
    assert.equal(await requestFromOtherHost(new URL('/api' + url.pathname, url)), 404);
    const combined = await fetch(url, { headers: { Range: 'bytes=0-1,8-10' } });
    assert.equal(combined.status, 200);
    assert.deepEqual(Buffer.from(await combined.arrayBuffer()), original);

    const replacement = Buffer.concat([original, Buffer.from(' Different representation.')]);
    await writeFile(`.local-data/photos/${photo}/original`, replacement);
    const changed = await fetch(url, { headers: { Range: `bytes=${cut}-`, 'If-Range': etag } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), etag);
    assert.equal(changed.headers.get('content-range'), null);
    assert.deepEqual(Buffer.from(await changed.arrayBuffer()), replacement);

    await db.query("UPDATE photos SET retired_at=now() WHERE id=$1", [photo]);
    assert.equal((await fetch(url, { headers: { Range: 'bytes=0-2' } })).status, 404);
    await db.query('UPDATE photos SET retired_at=NULL WHERE id=$1', [photo]);
    await db.query("UPDATE download_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [hash]);
    for (const method of ['GET', 'HEAD']) {
      const expired = await fetch(url, { method, headers: { Range: 'bytes=0-2' } });
      assert.equal(expired.status, 404);
      assert.equal(expired.headers.get('content-range'), null);
      assert.equal(await expired.text(), '');
    }
  } finally {
    await db.query('DELETE FROM orders WHERE id=$1', [order]);
    await db.query('DELETE FROM photos WHERE id=$1', [photo]);
    await removePhoto(photo);
  }
});
