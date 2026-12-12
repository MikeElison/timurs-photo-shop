import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const checkout = process.cwd();
const httpOnly = process.argv[2] === '--uploads-only';
const suite = process.argv[2] === '--browser' ? 'tests/browser' : 'tests/integration';
// PostgreSQL Unix socket paths are limited in length on macOS.
const temporaryRoot = await realpath('/tmp');
const work = await mkdtemp(path.join(temporaryRoot, 'timurs-test-'));
const abort = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => abort.abort());

async function portForTestServer() {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

let app, appExit, startedDb = false;
let env;
function run(args) {
  const child = spawn(process.execPath, args, { cwd: work, env, stdio: 'inherit' });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error('Test command exited with ' + (code ?? signal))));
    if (args[0] !== 'scripts/db.mjs') {
      const stop = () => child.kill();
      abort.signal.addEventListener('abort', stop, { once: true });
      child.once('exit', () => abort.signal.removeEventListener('abort', stop));
    }
  });
}

try {
  const port = await portForTestServer();
  const origin = 'http://127.0.0.1:' + port;
  env = {
    PATH: process.env.PATH, TMPDIR: temporaryRoot, NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1',
    LOCAL_CATALOG: '1', APP_URL: origin, TEST_APP_URL: origin,
    PHOTO_STORAGE: 'local', MAIL_TRANSPORT: 'local',
    STRIPE_SECRET_KEY: 'sk_test_IsolatedSuite', STRIPE_WEBHOOK_SECRET: 'whsec_synthetic_not_a_real_secret',
  };
  // Copy the working source, including local edits. The allowlist excludes private
  // settings, output, database, mail and photographs from the working checkout.
  const entries = ['app', 'components', 'db', 'lib', 'pages', 'public', 'scripts', 'tests',
    'package.json', 'package-lock.json', 'next.config.ts', 'proxy.ts', 'tsconfig.json', 'AGENTS.md', 'node_modules'];
  for (const entry of entries) {
    abort.signal.throwIfAborted();
    await cp(path.join(checkout, entry), path.join(work, entry), {
      recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true,
    });
  }
  startedDb = true;
  await run(['scripts/db.mjs', 'start']);
  abort.signal.throwIfAborted();
  // Compile the gallery and app routes before the HTTP assertions begin.
  app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)],
    { cwd: work, env, stdio: 'inherit', detached: true });
  let appStopped = false;
  appExit = new Promise(resolve => {
    app.once('error', () => { appStopped = true; resolve(); });
    app.once('exit', () => { appStopped = true; resolve(); });
  });
  for (let tries = 0; ; tries++) {
    abort.signal.throwIfAborted();
    if (appStopped || tries === 100) throw new Error('The isolated test app did not start.');
    const healthy = await fetch(origin, { signal: AbortSignal.timeout(2500) }).then(async response => {
      await response.arrayBuffer();
      return response.ok;
    }).catch(() => false);
    if (healthy && !appStopped) break;
    await wait(250, undefined, { signal: abort.signal });
  }
  if (!httpOnly) {
    const tests = (await readdir(path.join(work, suite))).filter(name => name.endsWith('.test.ts')).sort();
    await run(['--conditions=react-server', '--import', 'tsx', '--test', '--test-concurrency=1',
      ...tests.map(name => `${suite}/${name}`)]);
  } else {
    await run(['--conditions=react-server', '--import', 'tsx', 'scripts/check-upload-http.mjs']);
  }
} finally {
  if (app?.pid) {
    try { process.kill(-app.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    await appExit;
  }
  try {
    if (startedDb) await run(['scripts/db.mjs', 'stop']);
  } finally { await rm(work, { recursive: true, force: true }); }
}
