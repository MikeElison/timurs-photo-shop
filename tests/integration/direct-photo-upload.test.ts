import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { downloadResponse } from '../../lib/download-response';
import { findUploaded } from '../../lib/catalog';
import { db } from '../../lib/db';
import { objectClient } from '../../lib/object-storage';
import { issueDownload } from '../../lib/orders';
import { rawFixture } from './raw-fixture';
import { fileFormatLabel, originalSpecs, rawFormats, type RawFormat } from '../../lib/photo-metadata';
import { prices } from '../../lib/photos';
import { prepareImageDraft } from '../../lib/photo-upload';
import { saveDirectPhotoDraft, startDirectPhotoUpload } from '../../lib/direct-photo-upload';
import { MAX_RAW_UPLOAD_BYTES, MAX_UPLOAD_BYTES } from '../../lib/upload-limits';
import { hashToken, newToken } from '../../lib/security';

after(() => db.end());

test('direct JPEG, PNG and RAW uploads preserve private originals, enforce limits and keep the correct download format', async t => {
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
  const attempt = randomUUID();
  const attempts = [attempt], orders: string[] = [];
  try {
    const { jpeg, raw: dng } = await rawFixture();
    const raw = Buffer.concat([dng], 22 * 1024 * 1024);
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    const tooLarge = new FormData();
    tooLarge.set('name', 'large.dng');
    tooLarge.set('size', String(MAX_RAW_UPLOAD_BYTES + 1));
    tooLarge.set('attemptId', attempt);
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 250 MiB/);
    tooLarge.set('name', 'large.PNG');
    tooLarge.set('size', String(MAX_UPLOAD_BYTES + 1));
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 50 MiB/);
    tooLarge.set('rawCandidate', '1');
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 50 MiB/);
    tooLarge.set('name', 'large.jpeg');
    tooLarge.set('size', String(MAX_RAW_UPLOAD_BYTES + 1));
    await assert.rejects(startDirectPhotoUpload(email, tooLarge), /up to 250 MiB/);
    async function sign(name: string, bytes: Buffer, uploadAttempt = attempt, rawCandidate = false) {
      const form = new FormData();
      form.set('name', name);
      form.set('size', String(bytes.length));
      form.set('attemptId', uploadAttempt);
      if (rawCandidate) form.set('rawCandidate', '1');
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
    const wrongExtension = await sign('original.nef', raw);
    await assert.rejects(saveDirectPhotoDraft(email, wrongExtension.id, attempt, photoFields),
      /This file contains DNG camera RAW data\. Upload it with the \.dng filename extension\./);
    const tiff = await sign('ordinary.jpeg', (await rawFixture('tiff')).raw, attempt, true);
    await assert.rejects(saveDirectPhotoDraft(email, tiff.id, attempt, photoFields), /contents do not match/);
    const broken = await sign('truncated.jpg', dng.subarray(0, 12), attempt);
    await assert.rejects(saveDirectPhotoDraft(email, broken.id, attempt, photoFields), /contents do not match/);
    const falseName = await sign('actually-png.jpeg', await sharp(jpeg).png().toBuffer());
    await assert.rejects(saveDirectPhotoDraft(email, falseName.id, attempt, photoFields), /contents do not match/);
    const largeJpeg = Buffer.concat([jpeg], MAX_UPLOAD_BYTES + 1);
    await assert.rejects(sign('oversized.jpeg', largeJpeg), /up to 50 MiB/);
    const falseHint = await sign('oversized.jpeg', largeJpeg, attempt, true);
    await assert.rejects(saveDirectPhotoDraft(email, falseHint.id, attempt, photoFields), /up to 50 MiB/);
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
    async function checkDownload(photoId: string, format: RawFormat, original: Buffer) {
      const order = randomUUID(), access = newToken();
      orders.push(order);
      await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,access_hash,access_expires_at)
        VALUES($1,$2,$3,'RAW fixture','personal','TEST','GBP',150,'pending',$4,now()+interval '1 hour')`, [order, photoId, email, hashToken(access)]);
      assert.equal(await issueDownload(access), undefined);
      await db.query("UPDATE orders SET status='paid' WHERE id=$1", [order]);
      const token = await issueDownload(access);
      assert.ok(token);
      const response = await downloadResponse('GET', new Headers({ Host: new URL(testOrigin).host }), token);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'application/octet-stream');
      assert.equal(response.headers.get('content-disposition'), `attachment; filename="timurs-${order}.${format}"`);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), original);
    }
    await checkDownload(id, 'dng', raw);

    for (const format of rawFormats) {
      await t.test(`${format} with its own or either JPEG suffix keeps RAW details, preview and exact paid download`, async () => {
        const { raw: bytes, jpeg: embedded } = await rawFixture(format);
        const nativeName = 'test.v1.' + format.toUpperCase();
        for (const name of [nativeName, 'test.v1.JpEg', 'test.v1.jpg']) {
          const uploadAttempt = randomUUID();
          attempts.push(uploadAttempt);
          const staged = await sign(name, bytes, uploadAttempt);
          const recognised: RawFormat[] = [];
          const result = await saveDirectPhotoDraft(email, staged.id, uploadAttempt, photoFields, f => recognised.push(f));
          assert.equal(result, 'saved');
          assert.deepEqual(recognised, name === nativeName ? [] : [format]);
          const { rows: [row] } = await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [uploadAttempt]);
          const photo = await findUploaded(row.id, false);
          assert.ok(photo && !photo.published && photo.storage.backend === 's3');
          assert.equal(photo.originalFormat, format);
          assert.equal(photo.originalBytes, bytes.length);
          assert.deepEqual(photo.originalDimensions, { width: 6000, height: 4000 });
          assert.equal(photo.originalColourProfile, undefined);
          assert.deepEqual(photo.captureDetails?.OriginalFilename, { value: 'test.v1.' + format, visible: false });
          assert.notEqual(photo.captureDetails?.BitsPerSample?.value, '8');
          const prefix = '/' + bucket + '/' + photo.storage.prefix;
          assert.equal(objects.get(prefix + '/original')?.type, 'application/octet-stream');
          const preview = objects.get(prefix + '/preview.jpg')!;
          assert.equal(preview.type, 'image/jpeg');
          assert.notDeepEqual(preview.bytes, embedded);
          assert.equal((await sharp(preview.bytes).metadata()).exif, undefined);
          assert.ok((await sharp(preview.bytes).extractChannel('red').raw().toBuffer()).some(value => value > 100));
          await db.query('UPDATE photos SET published=true, published_at=now() WHERE id=$1', [photo.id]);
          const publicPhoto = await findUploaded(photo.id);
          assert.ok(publicPhoto && !publicPhoto.captureDetails?.OriginalFilename);
          assert.deepEqual(originalSpecs(photo), originalSpecs(publicPhoto));
          assert.equal(originalSpecs(publicPhoto).find(row => row.key === 'format')?.value, fileFormatLabel(format));
          await checkDownload(photo.id, format, bytes);
        }
      });
    }

    await t.test('a Nikon NEF with a JPEG name stays RAW throughout preview, retry and paid download', async () => {
      const { raw: nef } = await rawFixture('nef');
      await assert.rejects(prepareImageDraft(nef, 'camera.jpeg'), /NEF camera RAW data.*RAW uploads enabled/);
      const pngAttempt = randomUUID();
      const pngName = await sign('camera.png', nef, pngAttempt);
      await assert.rejects(saveDirectPhotoDraft(email, pngName.id, pngAttempt, photoFields), /NEF camera RAW data.*\.nef filename extension/);
      for (const [name, bytes] of [['camera.jpeg', nef], ['camera.JPG', Buffer.concat([nef], MAX_UPLOAD_BYTES + 1)]] as const) {
        const uploadAttempt = randomUUID();
        attempts.push(uploadAttempt);
        const staged = await sign(name, bytes, uploadAttempt, bytes.length > MAX_UPLOAD_BYTES);
        const copies = copyRequests.length;
        assert.equal(await saveDirectPhotoDraft(email, staged.id, uploadAttempt, photoFields), 'saved');
        assert.equal(objects.has('/' + bucket + '/' + staged.fields.key), false);
        const { rows: [row] } = await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [uploadAttempt]);
        const photo = await findUploaded(row.id, false);
        assert.ok(photo && photo.storage.backend === 's3' && !photo.published);
        assert.equal(photo.originalFormat, 'nef');
        assert.equal(photo.originalBytes, bytes.length);
        assert.deepEqual(photo.originalDimensions, { width: 6000, height: 4000 });
        assert.deepEqual(photo.captureDetails?.Make, { value: 'NIKON', visible: false });
        assert.deepEqual(photo.captureDetails?.OriginalFilename, { value: 'camera.nef', visible: false });
        const key = '/' + bucket + '/' + photo.storage.prefix;
        assert.equal(objects.get(key + '/original')?.type, 'application/octet-stream');
        assert.deepEqual(objects.get(key + '/original')?.bytes, bytes);
        const preview = sharp(objects.get(key + '/preview.jpg')!.bytes);
        const meta = await preview.metadata();
        assert.equal(meta.format, 'jpeg');
        assert.equal(meta.exif, undefined);
        assert.ok((await preview.extractChannel('red').raw().toBuffer()).some(value => value > 100), 'Watermark on the teal preview');
        const retry = await sign('camera.nef', bytes, uploadAttempt);
        assert.equal(await saveDirectPhotoDraft(email, retry.id, uploadAttempt, photoFields), 'saved');
        assert.equal(copyRequests.length, copies + 1);
        await checkDownload(photo.id, 'nef', bytes);
      }
    });

    const jpegAtLimit = Buffer.concat([jpeg], MAX_UPLOAD_BYTES);
    const png = await sharp(jpeg).png().toBuffer();
    const spoofedRasterAttempt = randomUUID();
    const spoofedRaster = await sign('jpeg-renamed.png', jpeg, spoofedRasterAttempt);
    await assert.rejects(saveDirectPhotoDraft(email, spoofedRaster.id, spoofedRasterAttempt, photoFields), /contents do not match/);
    for (const [format, original] of [['jpeg', jpegAtLimit], ['png', png]] as const) {
      const rasterAttempt = randomUUID();
      attempts.push(rasterAttempt);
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
    await db.query('DELETE FROM orders WHERE id=ANY($1::uuid[])', [orders]);
    await db.query('DELETE FROM photos WHERE upload_attempt_id=ANY($1::uuid[])', [attempts]);
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
    objectClient().destroy();
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
