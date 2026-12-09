import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { makePreview, storePhoto, removePhoto } from '../../lib/photo-storage';
import { prices } from '../../lib/photos';

after(() => db.end());

test('smaller preview variants remain private for drafts and detail alt text describes the image', async () => {
  const id = randomUUID();
  const original = await sharp({ create: { width: 1600, height: 1040, channels: 3, background: '#334555' } }).jpeg().toBuffer();
  const result = await makePreview(original);
  const preview = testOrigin + '/previews/' + id;
  try {
    await storePhoto(id, original, result.preview, undefined, result.variants);
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices,image_description,responsive_preview) VALUES ($1,'Test image','Tests','Test fixture',1600,1040,$2,'Pale clouds above the blue shore',true)", [id, prices]);
    assert.equal((await fetch(preview + '?size=480', { redirect: 'manual' })).status, 307);
    await db.query('UPDATE photos SET published=true WHERE id=$1', [id]);
    const response = await fetch(preview + '?size=480');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const pixels = Buffer.from(await response.arrayBuffer());
    assert.ok(pixels.length < result.preview.length);
    const metadata = await sharp(pixels).metadata();
    assert.equal(metadata.width, 480);
    assert.equal(metadata.exif, undefined);
    const { data } = await sharp(pixels).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data.some(pixel => pixel > 140), 'The resized preview contains the light watermark');
    const html = await (await fetch(testOrigin + '/photos/photo-' + id)).text();
    assert.match(html, /alt="Pale clouds above the blue shore"/);
    assert.match(html, /\?size=480 480w/);
    await unlink(`.local-data/photos/${id}/preview-960.jpg`);
    const missing = await fetch(preview + '?size=960');
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('cache-control') ?? '', /no-store/);
    await db.query('UPDATE photos SET published=false WHERE id=$1', [id]);
    assert.equal((await fetch(preview + '?size=960', { redirect: 'manual' })).status, 307);
  } finally {
    await db.query('DELETE FROM photos WHERE id=$1', [id]);
    await removePhoto(id);
  }
});
