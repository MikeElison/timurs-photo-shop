import './test-environment.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { db } from '../../lib/db';

const run = promisify(execFile);
const bucket = 'private-inventory-fixture';
const localRoot = '.local-data/photos';
after(() => db.end());

test('upload dry run compares local and paged S3 inventories with all catalogue states', async () => {
  const [published, draft, retired, foreignBucket, localOrphan, localSymlink, unrelated] = Array.from({ length: 7 }, () => randomUUID());
  const photoPrefix = (id: string) => `photos/${id}/${randomUUID()}`;
  const draftPrefix = photoPrefix(draft), retiredPrefix = photoPrefix(retired);
  const otherBucketPrefix = photoPrefix(foreignBucket), retryPrefix = photoPrefix(draft);
  const firstKeys = [draftPrefix + '/original', retiredPrefix + '/preview.jpg', retryPrefix + '/preview-480.jpg',
    `raw-incoming/${randomUUID()}`, 'photos/foreign-object/original', photoPrefix(unrelated) + '/notes.txt'];
  const nextKeys = [retryPrefix + '/original', otherBucketPrefix + '/original'];
  const requests: string[] = [];
  let responseMode: 'complete' | 'truncated' | 'denied' = 'complete';
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    const cursor = url.searchParams.get('continuation-token');
    requests.push(`${request.method} ${url.pathname} ${url.searchParams.get('prefix')} ${cursor ?? '-'}`);
    if (request.method !== 'GET' || !request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') ||
        url.searchParams.get('list-type') !== '2' || url.searchParams.get('prefix') !== 'photos/') {
      return response.writeHead(400).end();
    }
    if (responseMode === 'denied') return response.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
    const keys = cursor === null ? firstKeys : nextKeys;
    const next = cursor === null && responseMode === 'complete' ? '<NextContinuationToken>page-two</NextContinuationToken>' : '';
    const xml = `<ListBucketResult><IsTruncated>${cursor === null}</IsTruncated>${next}${keys.map(key => `<Contents><Key>${key}</Key></Contents>`).join('')}</ListBucketResult>`;
    response.writeHead(200, { 'Content-Type': 'application/xml' }).end(xml);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env, PHOTO_STORAGE: 's3', S3_BUCKET: bucket, S3_REGION: 'eu-west-2',
    S3_ENDPOINT: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    S3_ACCESS_KEY_ID: 'synthetic-report-key', S3_SECRET_ACCESS_KEY: 'synthetic-report-secret',
  };
  const report = (...args: string[]) => run('npm', ['run', '--silent', 'photos:report-untracked', '--', ...args], { env });
  const catalogue = () => db.query('SELECT * FROM photos WHERE id=ANY($1::uuid[]) ORDER BY id', [[published, draft, retired, foreignBucket]]);
  try {
    await mkdir(`${localRoot}/${published}`, { recursive: true });
    await mkdir(`${localRoot}/${localOrphan}`);
    await writeFile(`${localRoot}/${published}/original`, 'published original');
    await writeFile(`${localRoot}/${localOrphan}/preview.jpg`, 'partial upload');
    await symlink(localOrphan, `${localRoot}/${localSymlink}`);
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices,published) VALUES($1,'Test photo','Fixture','Test',800,600,'{}',true)", [published]);
    for (const [id, prefix, recordedBucket] of [[draft, draftPrefix, bucket], [retired, retiredPrefix, bucket], [foreignBucket, otherBucketPrefix, 'other-fixture-bucket']]) {
      await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices,storage) VALUES($1,'Test photo','Fixture','Test',800,600,'{}',$2)",
        [id, { backend: 's3', bucket: recordedBucket, prefix }]);
    }
    await db.query('UPDATE photos SET retired_at=now(), deletion_requested_at=now() WHERE id=$1', [retired]);
    const before = (await catalogue()).rows;

    const { stdout, stderr } = await report('--local');
    assert.equal(stderr, '');
    assert.deepEqual(requests, [`GET /${bucket}/ photos/ -`, `GET /${bucket}/ photos/ page-two`]);
    assert.match(stdout, /Scanned 6 photo location\(s\)/);
    assert.match(stdout, /3 untracked upload location\(s\)/);
    const candidates = stdout.split('\n').filter(line => line.startsWith('- '));
    assert.deepEqual(candidates, [
      `- ${localRoot}/${localOrphan} (preview.jpg)`,
      ...[`- s3://${bucket}/${otherBucketPrefix} (original)`, `- s3://${bucket}/${retryPrefix} (original, preview-480.jpg)`].sort(),
    ]);
    assert.deepEqual((await catalogue()).rows, before);
    assert.equal(await readFile(`${localRoot}/${published}/original`, 'utf8'), 'published original');
    assert.equal(await readFile(`${localRoot}/${localOrphan}/preview.jpg`, 'utf8'), 'partial upload');

    responseMode = 'truncated';
    await assert.rejects(report('--local'), (error: Error & { stdout: string; stderr: string }) => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /Could not complete the S3 photo listing/);
      return true;
    });
    responseMode = 'denied';
    await assert.rejects(report('--local'), (error: Error & { stdout: string; stderr: string }) => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /report-only s3:ListBucket/);
      assert.doesNotMatch(error.stderr, /synthetic-report-secret/);
      return true;
    });
    const previousRequests = requests.length;
    await assert.rejects(report('--local', '--apply'), /Usage: npm run photos:report-untracked/);
    await assert.rejects(report('--staging'), /Use the matching local or staging catalogue settings/);
    assert.equal(requests.length, previousRequests);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await db.query('DELETE FROM photos WHERE id=ANY($1::uuid[])', [[published, draft, retired, foreignBucket]]);
    await Promise.all([published, localOrphan, localSymlink].map(id => rm(`${localRoot}/${id}`, { recursive: true, force: true })));
  }
});
