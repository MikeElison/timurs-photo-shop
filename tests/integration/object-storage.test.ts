import './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { db } from '../../lib/db';
import { storePhoto, removePhoto, readPreview, readOriginal, assertOriginal } from '../../lib/photo-storage';
import { uploadStorage, objectClient, storageLocation } from '../../lib/object-storage';
import { issueDownload } from '../../lib/orders';
import { newToken, hashToken } from '../../lib/security';
import { GET as download } from '../../app/downloads/[token]/route';
after(async () => { await db.end(); });

test('private S3 transport preserves originals, isolates failed writes and streams only paid downloads; local photos coexist', async () => {
  const saved = { ...process.env };
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  let failPreview: string | undefined;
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
    response.writeHead(200, { 'Content-Length': object.bytes.length, 'Content-Type': object.type });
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
    const unknown = await download(new Request('http://localhost/downloads/unknown'), { params: Promise.resolve({ token: newToken() }) }); assert.equal(unknown.status, 404);
    await db.query("UPDATE orders SET status='paid' WHERE id=$1", [orderId]);
    const downloadToken = await issueDownload(token); assert.ok(downloadToken);
    const response = await download(new Request('http://localhost/downloads/test'), { params: Promise.resolve({ token: downloadToken }) });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store'); assert.equal(response.headers.get('content-type'), 'image/png'); assert.ok(response.headers.get('content-disposition')?.endsWith('.png"'));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
    process.env.S3_BUCKET = 'a-different-bucket';
    assert.deepEqual(await readPreview(id, location), preview, 'Recorded locations survive changes to the new-upload bucket');
    await db.query("UPDATE download_tokens SET expires_at=now()-interval '1 second' WHERE order_id=$1", [orderId]);
    assert.equal((await download(new Request('http://localhost/downloads/test'), { params: Promise.resolve({ token: downloadToken }) })).status,404);
  } finally {
    await db.query('DELETE FROM orders WHERE id=$1', [orderId]); await db.query('DELETE FROM photos WHERE id=$1', [id]);
    await removePhoto(id, location, [480]); await removePhoto(localId);
    objectClient().destroy();
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
