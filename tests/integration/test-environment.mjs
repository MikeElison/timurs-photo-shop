import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const origin = URL.parse(process.env.TEST_APP_URL ?? '');
const directory = process.cwd();
if (!origin || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port ||
    process.env.APP_URL !== origin.origin || process.env.STAGING_MODE === '1' || process.env.DATABASE_URL ||
    path.dirname(directory) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('timurs-test-') ||
    !existsSync('.local-data/postgres/PG_VERSION')) {
  throw new Error('Use npm run test:integration, npm run test:browser or npm run test:uploads:http to create the isolated test environment.');
}
export const testOrigin = origin.origin;
