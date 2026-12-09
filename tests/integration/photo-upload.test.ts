import './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { removePhoto } from '../../lib/photo-storage';
import { savePhotoDraft } from '../../lib/photo-upload';
import { prices } from '../../lib/photos';

const fields = { title: 'Upload fixture', collection: 'Tests', description: 'Draft', imageDescription: null, prices };
const original = await sharp({ create: { width: 1000, height: 600, channels: 3, background: 'teal' } }).jpeg().toBuffer();
const originalPath = (id: string) => `.local-data/photos/${id}/original`;
after(() => db.end());

async function cleanUp(photoIds: string[]) {
  await db.query('DELETE FROM photos WHERE id=ANY($1::uuid[])', [photoIds]);
  await Promise.all(photoIds.map(id => removePhoto(id)));
}

test('concurrent uploads for the same attempt save one draft and discard the losing files', { timeout: 10000 }, async () => {
  const attempt = randomUUID();
  const candidates: string[] = [];
  const pending = Promise.withResolvers<void>();
  const insert = async (text: string, values: unknown[]) => {
    candidates.push(String(values[0]));
    if (candidates.length === 2) pending.resolve();
    await pending.promise;
    return db.query(text, values);
  };
  try {
    const results = await Promise.all([
      savePhotoDraft(attempt, fields, original, insert),
      savePhotoDraft(attempt, fields, original, insert),
    ]);
    assert.deepEqual(results, ['saved', 'saved']);
    const { rows } = await db.query('SELECT id,title,published FROM photos WHERE upload_attempt_id=$1', [attempt]);
    assert.equal(rows.length, 1);
    const photo = rows[0];
    assert.equal(photo.published, false);
    assert.deepEqual(await readFile(originalPath(photo.id)), original);
    const loser = candidates.find(id => id !== photo.id);
    assert.ok(loser);
    await assert.rejects(access(originalPath(loser)), { code: 'ENOENT' });
    assert.equal(await savePhotoDraft(attempt, { ...fields, title: 'Different details' }, original), 'different');
    assert.equal((await db.query('SELECT title FROM photos WHERE id=$1', [photo.id])).rows[0].title, fields.title);
    await db.query('UPDATE photos SET retired_at=now() WHERE id=$1', [photo.id]);
    assert.equal(await savePhotoDraft(attempt, fields, original), 'retired');
  } finally {
    await cleanUp(candidates);
  }
});

test('an acknowledged read-back recovers an upload whose insert committed before the response was lost', async () => {
  const attempt = randomUUID();
  const candidates: string[] = [];
  try {
    const result = await savePhotoDraft(attempt, fields, original, async (text, values) => {
      candidates.push(String(values[0]));
      await db.query(text, values);
      throw new Error('Synthetic interruption after commit');
    });
    assert.equal(result, 'saved');
    const { rows } = await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [attempt]);
    assert.deepEqual(rows, [{ id: candidates[0] }]);
    assert.deepEqual(await readFile(originalPath(candidates[0])), original);
    const retry = await savePhotoDraft(attempt, fields, original, () => assert.fail('An existing draft needs no new insert'));
    assert.equal(retry, 'saved');
  } finally {
    await cleanUp(candidates);
  }
});
