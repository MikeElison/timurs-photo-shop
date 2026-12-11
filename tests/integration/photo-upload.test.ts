import './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { removePhoto } from '../../lib/photo-storage';
import { savePhotoDraft } from '../../lib/photo-upload';
import { deleteUnsoldPhoto } from '../../lib/photo-deletion';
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
  const insert = async (id: string, persist: () => Promise<boolean>) => {
    candidates.push(id);
    if (candidates.length === 2) pending.resolve();
    await pending.promise;
    return persist();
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
    const result = await savePhotoDraft(attempt, fields, original, async (id, persist) => {
      candidates.push(id);
      await persist();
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

test('an upload retry waiting behind permanent deletion cannot recreate the draft', { timeout: 12000 }, async () => {
  const attempt = randomUUID();
  const staged = Promise.withResolvers<void>(), finishUpload = Promise.withResolvers<void>();
  const candidates: string[] = [];
  const late = savePhotoDraft(attempt, fields, original, async (id, persist) => {
    candidates.push(id);
    staged.resolve();
    await finishUpload.promise;
    return persist();
  });
  const gate = await db.connect();
  let deletion: ReturnType<typeof deleteUnsoldPhoto> | undefined;
  async function waitForBlockedWriters(expected: number) {
    for (let i = 0; i < 120; i++) {
      const { rows } = await db.query(`SELECT count(*)::int AS count FROM pg_locks
        WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
      if (rows[0].count === expected) return;
      await delay(20);
    }
    assert.fail(`Expected ${expected} writer(s) to wait for the upload attempt lock`);
  }
  try {
    await Promise.race([staged.promise, late.then(() => assert.fail('Upload ended before reaching its save'))]);
    assert.equal(await savePhotoDraft(attempt, fields, original), 'saved');
    const id = (await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [attempt])).rows[0].id;
    candidates.push(id);

    await gate.query('BEGIN');
    await gate.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 526105))', [attempt]);
    deletion = deleteUnsoldPhoto(id, 1);
    await waitForBlockedWriters(1);
    finishUpload.resolve();
    await waitForBlockedWriters(2);
    await gate.query('COMMIT');

    assert.equal(await deletion, 'done');
    assert.equal(await late, 'retired');
    assert.equal((await db.query('SELECT id FROM photos WHERE upload_attempt_id=$1', [attempt])).rowCount, 0);
    for (const candidate of candidates) await assert.rejects(access(originalPath(candidate)), { code: 'ENOENT' });
  } finally {
    await gate.query('ROLLBACK').catch(() => {});
    gate.release();
    finishUpload.resolve();
    await Promise.allSettled([late, deletion]);
    await cleanUp(candidates);
    await db.query('DELETE FROM deleted_photo_upload_attempts WHERE attempt_id=$1', [attempt]);
  }
});
