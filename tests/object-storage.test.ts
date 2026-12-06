import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { uploadStorage, storageLocation, objectClient } from '../lib/object-storage';

test('storage configuration fails closed; invalid keys and insecure remote endpoints are rejected', () => {
  const saved = { ...process.env }, id = randomUUID();
  try {
    process.env.PHOTO_STORAGE = 'typo'; assert.throws(() => uploadStorage(id));
    process.env.PHOTO_STORAGE = 'local'; assert.deepEqual(uploadStorage(id), { backend: 'local' });
    assert.throws(() => storageLocation('../original'));
    process.env.PHOTO_STORAGE = 's3'; process.env.S3_BUCKET = 'test-bucket';
    const first = uploadStorage(id), second = uploadStorage(id); assert.notDeepEqual(first,second);
    assert.throws(() => storageLocation(id,{ backend:'s3',bucket:'test-bucket',prefix:`photos/${randomUUID()}/${randomUUID()}` }));
    process.env.S3_ENDPOINT = 'http://example.com'; assert.throws(objectClient);
    process.env.S3_ENDPOINT = 'https://user:password@example.com'; assert.throws(objectClient);
    process.env.S3_ENDPOINT = 'https://example.com/public'; assert.throws(objectClient);
    delete process.env.S3_ENDPOINT; delete process.env.S3_SECRET_ACCESS_KEY; assert.throws(objectClient);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env,saved);
  }
});
