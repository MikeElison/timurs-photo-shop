import nextEnv from '@next/env';
import { setTimeout } from 'node:timers/promises';
import { deliverOutbox } from '../lib/outbox';
import { db } from '../lib/db';
import { appOrigin } from '../lib/security';
import { checkDuePayments } from '../lib/payment-recovery';
import { stripePaymentClient, stripeSandboxKeyConfigured } from '../lib/stripe';
import { validateStagingMailSettings } from './mail-test-recipients.mjs';

const staging = process.env.STAGING_MODE === '1';
if (!staging) nextEnv.loadEnvConfig(process.cwd(), true);
const watching = process.argv.includes('--watch');
const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort());
process.once('SIGTERM', () => shutdown.abort());

async function processMail() {
  do {
    try {
      const processed = await deliverOutbox();
      if (!watching || processed) console.log(`Processed ${processed} due email job(s). Check Admin → Email outbox for status.`);
    } catch {
      console.error(staging ? 'Email worker could not process the staging queue. Check PostgreSQL and migrations.'
        : 'Email worker could not process the queue. Check PostgreSQL and run npm run db:start.');
      if (!watching) process.exitCode = 1;
    }
    if (watching && !shutdown.signal.aborted) await setTimeout(2000, undefined, { signal: shutdown.signal }).catch(() => {});
  } while (watching && !shutdown.signal.aborted);
}

async function watchPayments() {
  if (!stripeSandboxKeyConfigured()) {
    if (staging) console.log('Payment recovery is paused. Set the Stripe sandbox API key on the worker.');
    return;
  }
  const stripe = stripePaymentClient();
  console.log('Stripe sandbox payment recovery running.');
  while (!shutdown.signal.aborted) {
    try { await checkDuePayments(stripe); }
    catch { console.error('Payment recovery could not update orders. Check PostgreSQL and migrations.'); }
    await setTimeout(30_000, undefined, { signal: shutdown.signal }).catch(() => {});
  }
}

try {
  appOrigin();
  if (staging) {
    // A malformed allowlist must not turn queued messages into delivery failures.
    validateStagingMailSettings();
  } else if (process.env.LOCAL_CATALOG !== '1') throw new Error('Enable LOCAL_CATALOG=1 first.');
  if (watching) console.log('Email worker running. Press Ctrl+C to stop.');
  await Promise.all([processMail(), watching ? watchPayments() : undefined]);
} finally { await db.end(); }
