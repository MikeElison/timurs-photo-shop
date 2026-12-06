import nextEnv from '@next/env';
import { spawnSync } from 'node:child_process';
import Stripe from 'stripe';

nextEnv.loadEnvConfig(process.cwd(), true);
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--online')) {
  console.error('Usage: npm run stripe:check [-- --online]');
  process.exit(1);
}
let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'OK' : 'MISSING'}: ${message}`);
  if (!ok) failed = true;
}
check(process.env.LOCAL_CATALOG === '1', 'LOCAL_CATALOG=1');
let originOK = false;
try {
  const origin = new URL(process.env.APP_URL ?? 'http://127.0.0.1:3000');
  originOK = origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname) && origin.pathname === '/' && !origin.search && !origin.hash && !origin.username && !origin.password;
} catch {}
check(originOK, 'APP_URL is a local HTTP origin');
const testKeyConfigured = /^sk_test_[A-Za-z0-9]+$/.test(process.env.STRIPE_SECRET_KEY ?? '');
check(testKeyConfigured, 'Secret API key has the supported sk_test_ format');
check(/^whsec_[A-Za-z0-9]+$/.test(process.env.STRIPE_WEBHOOK_SECRET ?? ''), 'Local webhook signing secret is configured');
const cli = spawnSync('stripe', ['version'], { encoding: 'utf8', timeout: 5000 });
check(!cli.error && cli.status === 0, 'Stripe CLI is installed');
if (args.includes('--online')) {
  if (!testKeyConfigured) {
    check(false, 'Online check skipped until the test API key is configured');
  } else {
    try {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { maxNetworkRetries: 0, timeout: 10000 });
      const balance = await stripe.balance.retrieve();
      check(balance.livemode === false, 'Stripe accepted the API key in test mode (read-only request)');
    } catch {
      // SDK exceptions can contain private request details; never print them.
      check(false, 'Stripe API check failed; check sandbox key, permissions, and internet connection');
    }
  }
}
console.log('No credentials were printed. This does not verify listener connectivity or a completed payment.');
console.log('Next steps: docs/test-purchases.md');
process.exitCode = failed ? 1 : 0;
