import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { db } from '../../lib/db';
import { storePhoto, removePhoto, readPreview, readOriginal, assertOriginal, assertPhotoAssets } from '../../lib/photo-storage';
import { uploadStorage, objectClient, storageLocation, ObjectPhotoStore, storageFailureKind } from '../../lib/object-storage';
import { issueDownload } from '../../lib/orders';
import { newToken, hashToken } from '../../lib/security';
import { downloadResponse } from '../../lib/download-response';
after(async () => { await db.end(); });

function download(token: string, headers: Record<string, string> = {}) {
  return downloadResponse('GET', new Headers({ Host: new URL(testOrigin).host, ...headers }), token);
}

test('private S3 transport preserves originals, isolates failed writes and streams only paid downloads; local photos coexist', async () => {
  const saved = { ...process.env };
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  let failPreview: string | undefined;
  let ignoreRange = false;
  const ranges: string[] = [];
  const server = http.createServer(async (request, response) => {
    if (!request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) { response.writeHead(403).end(); return; }
    const key = new URL(request.url!, 'http://localhost').pathname;
    if (request.method === 'PUT') {
      if (objects.has(key) && request.headers['if-none-match'] === '*') { response.writeHead(412).end('<Error><Code>PreconditionFailed</Code></Error>'); return; }
      if (failPreview && key.endsWith(failPreview)) { response.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>'); return; }
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      objects.set(key, { bytes: Buffer.concat(chunks), type: String(request.headers['content-type']) }); response.writeHead(200, { ETag: '"test"' }).end(); return;
    }
    if (request.method === 'DELETE') { objects.delete(key); response.writeHead(204).end(); return; }
    const object = objects.get(key);
    if (!object) { response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>'); return; }
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
    if (range && request.method === 'GET') ranges.push(`${range[0]} ${request.headers['if-match']}`);
    if (range && !ignoreRange) {
      const start = Number(range[1]), end = Number(range[2]);
      const part = object.bytes.subarray(start, end + 1);
      response.writeHead(206, { 'Content-Length': part.length, 'Content-Type': object.type, ETag: '"test"',
        'Content-Range': `bytes ${start}-${end}/${object.bytes.length}` }).end(part);
      return;
    }
    response.writeHead(200, { 'Content-Length': object.bytes.length, 'Content-Type': object.type, ETag: '"test"' });
    response.end(request.method === 'HEAD' ? undefined : object.bytes);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  Object.assign(process.env, { NODE_ENV: 'development', LOCAL_CATALOG: '1', PHOTO_STORAGE: 's3', S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_REGION: 'auto', S3_BUCKET: 'private-test-bucket', S3_ACCESS_KEY_ID: 'synthetic', S3_SECRET_ACCESS_KEY: 'synthetic' });
  const id = randomUUID(), localId = randomUUID(), orderId = randomUUID();
  const location = uploadStorage(id), second = uploadStorage(id);
  const original = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.from('exact private test bytes')]), preview = Buffer.from('watermarked test preview');
  try {
    assert.equal(location.backend, 's3'); assert.notDeepEqual(location, second);
    assert.throws(() => storageLocation(id, { backend: 's3', bucket: 'private-test-bucket', prefix: '../original' }));
    const small = Buffer.from('small watermarked preview');
    await storePhoto(id, original, preview, location, { 480: small });
    assert.deepEqual(await readPreview(id, location, 480), small);
    const before = new Map(objects);
    await assert.rejects(storePhoto(id, Buffer.from('replacement'), preview, location));
    assert.deepEqual(objects, before, 'A rejected original write must never delete an existing original');
    assert.deepEqual(await readPreview(id, location), preview);
    await assertOriginal(id, location);
    await assertPhotoAssets(id, location, [480]);
    await assert.rejects(assertPhotoAssets(id, location, [480, 960]), error => storageFailureKind(error) === 'missing');
    assert.equal((await fetch(`${process.env.S3_ENDPOINT}/private-test-bucket/${location.backend === 's3' ? location.prefix : ''}/original`)).status, 403);
    failPreview = '/preview-480.jpg';
    await assert.rejects(storePhoto(id, original, preview, second, { 480: small }));
    assert.deepEqual(objects, before, 'Only this failed upload may be cleaned up');
    failPreview = undefined;
    await storePhoto(localId, original, preview);
    assert.deepEqual(await readFile(`.local-data/photos/${localId}/original`), original);
    assert.deepEqual(Buffer.from(await new Response((await readOriginal(localId)).body).arrayBuffer()), original);
    await db.query('INSERT INTO photos(id,title,collection,description,width,height,prices,storage) VALUES($1,$2,$3,$4,360,180,$5,$6)', [id, 'TEST object storage', 'Tests', 'Disposable fixture', {}, location]);
    const token = newToken();
    await db.query("INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,access_hash,access_expires_at) VALUES($1,$2,'storage@example.invalid','Snapshot','personal','TEST','GBP',150,'pending',$3,now()+interval '1 hour')", [orderId,id,hashToken(token)]);
    assert.equal(await issueDownload(token), undefined);
    const unknown = await download(newToken()); assert.equal(unknown.status, 404);
    await db.query("UPDATE orders SET status='paid' WHERE id=$1", [orderId]);
    const downloadToken = await issueDownload(token); assert.ok(downloadToken);
    const response = await download(downloadToken);
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store, no-transform'); assert.equal(response.headers.get('content-type'), 'image/png'); assert.ok(response.headers.get('content-disposition')?.endsWith('.png"'));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
    const resume = () => download(downloadToken, { Range: 'bytes=8-', 'If-Range': '"test"' });
    const partial = await resume();
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 8-${original.length - 1}/${original.length}`);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), original.subarray(8));
    assert.deepEqual(ranges, [`bytes=8-${original.length - 1} "test"`]);
    ignoreRange = true;
    assert.equal((await resume()).status, 404, 'A full upstream response cannot be passed off as a range');
    process.env.S3_BUCKET = 'a-different-bucket';
    assert.deepEqual(await readPreview(id, location), preview, 'Recorded locations survive changes to the new-upload bucket');
    await db.query("UPDATE download_tokens SET expires_at=now()-interval '1 second' WHERE order_id=$1", [orderId]);
    const requestsBeforeExpiry = ranges.length;
    assert.equal((await resume()).status, 404);
    assert.equal(ranges.length, requestsBeforeExpiry, 'An expired entitlement cannot open the S3 object');
    assert.equal((await download(downloadToken)).status,404);
  } finally {
    await db.query('DELETE FROM orders WHERE id=$1', [orderId]); await db.query('DELETE FROM photos WHERE id=$1', [id]);
    await removePhoto(id, location, [480]); await removePhoto(localId);
    objectClient().destroy();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('S3 deadlines cap stalled headers and preview bodies, and terminate idle original streams', { timeout: 8000 }, async () => {
  const saved = { ...process.env };
  let stallHeaders = false;
  let activeBody: http.ServerResponse | undefined;
  const server = http.createServer((request, response) => {
    if (stallHeaders) return;
    response.writeHead(200, { 'Content-Length': '10', 'Content-Type': 'image/jpeg' });
    if (request.method === 'HEAD') response.end();
    else {
      activeBody = response;
      response.write('partial');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  Object.assign(process.env, {
    PHOTO_STORAGE: 's3', S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_REGION: 'auto',
    S3_BUCKET: 'private-test-bucket', S3_ACCESS_KEY_ID: 'synthetic', S3_SECRET_ACCESS_KEY: 'synthetic',
  });
  const client = objectClient();
  try {
    const location = uploadStorage(randomUUID());
    assert.equal(location.backend, 's3');
    await new ObjectPhotoStore(client).head(location);
    const handler = client.config.requestHandler;
    assert.ok(handler instanceof NodeHttpHandler);
    assert.equal(handler.httpHandlerConfigs().throwOnRequestTimeout, true);
    assert.ok(handler.httpHandlerConfigs().socketTimeout);

    const bounded = new ObjectPhotoStore(client, 150);
    const timedOut = (error: unknown) => storageFailureKind(error) === 'timeout';
    stallHeaders = true;
    await assert.rejects(bounded.head(location), timedOut);
    stallHeaders = false;
    await assert.rejects(bounded.preview(location), timedOut);

    handler.updateHttpClientConfig('socketTimeout', 150);
    const streamed = await new ObjectPhotoStore(client, 1500).original(location);
    assert.equal(streamed.size, 10);
    const reader = streamed.body.getReader();
    const initial = await reader.read();
    assert.equal(Buffer.from(initial.value!).toString(), 'partial');
    await assert.rejects(reader.read(), timedOut);

    // A transfer can take longer than the header deadline if data keeps arriving.
    handler.updateHttpClientConfig('socketTimeout', 1500);
    const healthy = await bounded.original(location);
    const bytes = new Response(healthy.body).text();
    await wait(200);
    activeBody?.end('end');
    assert.equal(await bytes, 'partialend');
  } finally {
    client.destroy();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
