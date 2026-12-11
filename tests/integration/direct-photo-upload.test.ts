import './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { GET as download } from '../../app/downloads/[token]/route';
import { findUploaded } from '../../lib/catalog';
import { db } from '../../lib/db';
import { objectClient } from '../../lib/object-storage';
import { issueDownload } from '../../lib/orders';
import { prices } from '../../lib/photos';
import { saveDirectPhotoDraft, startDirectPhotoUpload } from '../../lib/direct-photo-upload';
import { MAX_RAW_UPLOAD_BYTES, MAX_UPLOAD_BYTES } from '../../lib/upload-limits';
import { hashToken, newToken } from '../../lib/security';

after(() => db.end());

// Two minimal TIFF directories exercise ExifTool's DNG recognition and JPEG extraction.
async function rawFixture() {
  const jpeg = await sharp({ create: { width: 600, height: 400, channels: 3, background: 'teal' } }).jpeg().toBuffer();
  const first = [[256, 4, 1, 6000], [257, 4, 1, 4000], [271, 2, 4, 0x00535454], [50706, 1, 4, 0x00000401]];
  const firstOffset = 8;
  const secondOffset = firstOffset + 2 + first.length * 12 + 4;
  const header = Buffer.alloc(secondOffset + 2 + 6 * 12 + 4);
  const second = [[254, 4, 1, 1], [256, 4, 1, 600], [257, 4, 1, 400], [259, 3, 1, 7],
    [273, 4, 1, header.length], [279, 4, 1, jpeg.length]];
  header.write('II');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(firstOffset, 4);
  function writeDirectory(offset: number, entries: number[][], next: number) {
    header.writeUInt16LE(entries.length, offset);
    let record = offset + 2;
    for (const [tag, type, count, value] of entries) {
      header.writeUInt16LE(tag, record);
      header.writeUInt16LE(type, record + 2);
      header.writeUInt32LE(count, record + 4);
      header.writeUInt32LE(value, record + 8);
      record += 12;
    }
    header.writeUInt32LE(next, record);
  }
  writeDirectory(firstOffset, first, secondOffset);
  writeDirectory(secondOffset, second, 0);
  // Pad the fixture so the storage path has to stream a sizeable original.
  return { jpeg, raw: Buffer.concat([header, jpeg], 22 * 1024 * 1024) };
}

test('direct JPEG, PNG and RAW uploads preserve private originals, enforce limits and keep the correct download format', async () => {
  const savedEnv = { ...process.env };
  const photoFields = { title: 'RAW fixture', collection: 'Tests', description: 'Draft', imageDescription: null, prices };
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  const bucket = 'private-raw-fixture';
  const etag = '"fixture"';
  const copyRequests: string[] = [];
  const server = createServer(async (request, response) => {
    if (!request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ')) return response.writeHead(403).end();
    const key = new URL(request.url!, 'http://localhost').pathname;
    if (request.method === 'PUT') {
      const source = request.headers['x-amz-copy-source'];
      if (typeof source === 'string') {
        const original = objects.get('/' + source);
        if (!original || request.headers['x-amz-copy-source-if-match'] !== etag) return response.writeHead(412).end();
        copyRequests.push(source);
        objects.set(key, { bytes: original.bytes, type: String(request.headers['content-type']) });
        return response.writeHead(200, { 'Content-Type': 'application/xml' }).end('<CopyObjectResult><ETag>"fixture"</ETag></CopyObjectResult>');
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      objects.set(key, { bytes: Buffer.concat(chunks), type: String(request.headers['content-type']) });
      return response.writeHead(200, { ETag: etag }).end();
    }
    if (request.method === 'DELETE') {
      objects.delete(key);
      return response.writeHead(204).end();
    }
    const object = objects.get(key);
    if (!object) return response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    return response.writeHead(200, { 'Content-Length': object.bytes.length, 'Content-Type': object.type, ETag: etag }).end(object.bytes);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  Object.assign(process.env, {
    PHOTO_STORAGE: 's3', S3_ENDPOINT: endpoint, S3_REGION: 'eu-west-2',
    S3_BUCKET: bucket, S3_ACCESS_KEY_ID: 'synthetic', S3_SECRET_ACCESS_KEY: 'synthetic',
  });
  const email = `raw-${randomUUID()}@example.invalid`;
  const order = randomUUID(), attempt = randomUUID();
  const rasterAttempts: string[] = [];
  try {
    const { jpeg, raw } = await rawFixture();
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    const tooLarge = new FormData();
    tooLarge.set('name', 'large.dng');
    tooLarge.set('size', String(MAX_RAW_UPLOAD_BYTES + 1));
    tooLarge.set('attemptId', attempt);
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 250 MiB/);
    tooLarge.set('name', 'large.PNG');
    tooLarge.set('size', String(MAX_UPLOAD_BYTES + 1));
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 50 MiB/);
    async function sign(name: string, bytes: Buffer, uploadAttempt = attempt) {
      const form = new FormData();
      form.set('name', name);
      form.set('size', String(bytes.length));
      form.set('attemptId', uploadAttempt);
      const upload = await startDirectPhotoUpload(email, form);
      assert.equal(upload.fields.key, 'raw-incoming/' + upload.id);
      const policy = JSON.parse(Buffer.from(upload.fields.Policy, 'base64').toString());
      assert.ok(policy.conditions.some((rule: unknown) => JSON.stringify(rule) === JSON.stringify(['content-length-range', bytes.length, bytes.length])));
      // Simulate receipt of the signed browser POST. All subsequent storage calls use the S3 SDK.
      objects.set('/' + bucket + '/' + upload.fields.key, { bytes, type: 'application/octet-stream' });
      return upload;
    }

    const spoofed = await sign('jpeg-renamed.dng', jpeg);
    await assert.rejects(saveDirectPhotoDraft(email, spoofed.id, attempt, photoFields), /contents do not match/);
    assert.equal(copyRequests.length, 0);

    const upload = await sign('original.DNG', raw);
    await assert.rejects(saveDirectPhotoDraft('another@example.invalid', upload.id, attempt, photoFields), /Start the photo upload again/);
    await assert.rejects(saveDirectPhotoDraft(email, upload.id, randomUUID(), photoFields), /Start the photo upload again/);
    assert.equal(await saveDirectPhotoDraft(email, upload.id, attempt, photoFields), 'saved');
    assert.deepEqual(copyRequests, [bucket + '/' + upload.fields.key]);
    assert.equal(objects.has('/' + bucket + '/' + upload.fields.key), false);
    const { id } = (await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [attempt])).rows[0];
    assert.equal(await findUploaded(id), undefined);
    const draft = await findUploaded(id, false);
    assert.ok(draft && draft.storage.backend === 's3');
    assert.equal(draft.originalFormat, 'dng');
    assert.equal(draft.originalBytes, raw.length);
    assert.deepEqual(draft.originalDimensions, { width: 6000, height: 4000 });
    assert.deepEqual(draft.captureDetails?.Make, { value: 'TTS', visible: false });
    const prefix = '/' + bucket + '/' + draft.storage.prefix;
    assert.deepEqual(objects.get(prefix + '/original')?.bytes, raw);
    const preview = objects.get(prefix + '/preview.jpg')!;
    assert.equal(preview.type, 'image/jpeg');
    assert.notDeepEqual(preview.bytes, jpeg);
    assert.equal((await sharp(preview.bytes).metadata()).exif, undefined);
    assert.equal((await fetch(endpoint + prefix + '/original')).status, 403);

    const retry = await sign('original.DNG', raw);
    assert.equal(await saveDirectPhotoDraft(email, retry.id, attempt, photoFields), 'saved');
    assert.equal(copyRequests.length, 1);
    const access = newToken();
    await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,access_hash,access_expires_at)
      VALUES($1,$2,$3,'RAW fixture','personal','TEST','GBP',150,'pending',$4,now()+interval '1 hour')`, [order, id, email, hashToken(access)]);
    assert.equal(await issueDownload(access), undefined);
    await db.query("UPDATE orders SET status='paid' WHERE id=$1", [order]);
    const token = await issueDownload(access);
    assert.ok(token);
    const response = await download(new Request('http://localhost/downloads/test'), { params: Promise.resolve({ token }) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.match(response.headers.get('content-disposition') ?? '', /\.dng"$/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), raw);

    const jpegAtLimit = Buffer.concat([jpeg], MAX_UPLOAD_BYTES);
    const png = await sharp(jpeg).png().toBuffer();
    const spoofedRasterAttempt = randomUUID();
    const spoofedRaster = await sign('jpeg-renamed.png', jpeg, spoofedRasterAttempt);
    await assert.rejects(saveDirectPhotoDraft(email, spoofedRaster.id, spoofedRasterAttempt, photoFields), /contents do not match/);
    for (const [format, original] of [['jpeg', jpegAtLimit], ['png', png]] as const) {
      const rasterAttempt = randomUUID();
      rasterAttempts.push(rasterAttempt);
      const staged = await sign('original.' + format.toUpperCase(), original, rasterAttempt);
      assert.equal(await saveDirectPhotoDraft(email, staged.id, rasterAttempt, photoFields), 'saved');
      const photo = (await db.query('SELECT original_format,original_bytes,storage FROM photos WHERE upload_attempt_id=$1', [rasterAttempt])).rows[0];
      assert.equal(photo.original_format, format);
      assert.equal(photo.original_bytes, original.length);
      const asset = objects.get('/' + bucket + '/' + photo.storage.prefix + '/original');
      assert.equal(asset?.type, 'image/' + format);
      assert.deepEqual(asset?.bytes, original);
    }
  } finally {
    await db.query('DELETE FROM orders WHERE id=$1', [order]);
    await db.query('DELETE FROM photos WHERE upload_attempt_id=ANY($1::uuid[])', [[attempt, ...rasterAttempts]]);
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
    objectClient().destroy();
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
