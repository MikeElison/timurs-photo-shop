import nextEnv from '@next/env';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

nextEnv.loadEnvConfig(process.cwd(), true);
const key = process.env.STRIPE_SECRET_KEY;
if (!/^sk_test_[A-Za-z0-9]+$/.test(key ?? '') || process.env.LOCAL_CATALOG !== '1') {
  console.error('Configure LOCAL_CATALOG=1 and a standard Stripe sandbox secret key in .env.local first.');
  process.exit(1);
}
let origin;
try {
  const url = new URL(process.env.APP_URL ?? 'http://127.0.0.1:3000');
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) throw new Error();
  origin = url.origin;
} catch {
  console.error('APP_URL must be a loopback HTTP origin.');
  process.exit(1);
}
// The CLI uses the same test key as Checkout, avoiding a different logged-in
// account. Keep its local configuration separate from other Stripe projects.
const folder = path.join(process.cwd(), '.local-data', 'stripe-cli');
mkdirSync(folder, { recursive: true, mode: 0o700 });
const child = spawn('stripe', ['--config', path.join(folder, 'config.toml'), 'listen', '--skip-update', '--events', 'checkout.session.completed,checkout.session.async_payment_succeeded', '--forward-to', `${origin}/api/stripe/webhook`], {
  env: { ...process.env, STRIPE_API_KEY: key }, stdio: ['ignore', 'pipe', 'pipe'],
});
let savedSecret;
function output(line) {
  const secret = line.match(/whsec_[A-Za-z0-9]+/)?.[0];
  if (secret && secret !== savedSecret) {
    try {
      const file = path.join(process.cwd(), '.env.local');
      const source = readFileSync(file, 'utf8');
      const setting = /^(?:export\s+)?STRIPE_WEBHOOK_SECRET\s*=.*$/gm;
      const content = setting.test(source)
        ? source.replace(setting, `STRIPE_WEBHOOK_SECRET=${secret}`)
        : `${source}${source.endsWith('\n') ? '' : '\n'}STRIPE_WEBHOOK_SECRET=${secret}\n`;
      const temporary = `${file}.${randomUUID()}.tmp`;
      writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, file);
      savedSecret = secret;
      console.log('Saved the listener signing secret privately in .env.local. Restart npm run dev if it was already running.');
    } catch {
      console.error('Could not save the listener signing secret. Stopping without printing credentials.');
      child.kill('SIGTERM');
      process.exitCode = 1;
      return;
    }
  }
  console.log(line.replaceAll(key, '[redacted API key]').replace(/whsec_[A-Za-z0-9]+/g, '[saved privately]'));
}
for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', output);
child.on('error', () => { console.error('Could not start Stripe CLI. Check that stripe is installed.'); process.exitCode = 1; });
child.on('exit', (code, signal) => { if (process.exitCode !== 1) process.exitCode = signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : code ?? 1; });
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
