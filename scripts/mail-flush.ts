import nextEnv from '@next/env';
import { setTimeout } from 'node:timers/promises';
import { deliverOutbox } from '../lib/outbox';
import { db } from '../lib/db';
import { appOrigin } from '../lib/security';
import { checkDuePayments } from '../lib/payment-recovery';
import { stripePaymentClient, stripeSandboxKeyConfigured } from '../lib/stripe';
import { recordWorkerCheck, type WorkerOutcome, type WorkerTask } from '../lib/worker-health';
import { redactExpiredMailLinks } from '../lib/outbox-retention';
import { pruneCustomerAccessRequests } from '../lib/customers';
import { validateStagingMailSettings } from './mail-test-recipients.mjs';

const staging = process.env.STAGING_MODE === '1';
if (!staging) nextEnv.loadEnvConfig(process.cwd(), true);
const watching = process.argv.includes('--watch');
const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort());
process.once('SIGTERM', () => shutdown.abort());

function checkReporter(task: WorkerTask) {
  let lastOutcome: WorkerOutcome | undefined;
  let nextWriteAt = 0;
  let writeFailed = false;
  return async (outcome: WorkerOutcome) => {
    const now = performance.now();
    if (outcome === lastOutcome && now < nextWriteAt) return;
    nextWriteAt = now + 15_000;
    lastOutcome = outcome;
    try {
      await recordWorkerCheck(task, outcome);
      writeFailed = false;
    } catch {
      if (!writeFailed) console.error('Could not record worker status. Check PostgreSQL and migrations.');
      writeFailed = true;
    }
  };
}

async function processMail() {
  const reportCheck = checkReporter('email');
  const onProgress = watching ? () => reportCheck('ok') : undefined;
  do {
    try {
      const processed = await deliverOutbox({ onProgress });
      await onProgress?.();
      if (!watching || processed) console.log(`Processed ${processed} due email job(s). Check Admin → Email outbox for status.`);
    } catch {
      console.error(staging ? 'Email worker could not process the staging queue. Check PostgreSQL and migrations.'
        : 'Email worker could not process the queue. Check PostgreSQL and run npm run db:start.');
      if (watching) await reportCheck('failed');
      else process.exitCode = 1;
    }
    if (watching && !shutdown.signal.aborted) await setTimeout(2000, undefined, { signal: shutdown.signal }).catch(() => {});
  } while (watching && !shutdown.signal.aborted);
}

async function watchPayments() {
  const stripe = stripeSandboxKeyConfigured() ? stripePaymentClient() : undefined;
  const reportCheck = checkReporter('payments');
  if (stripe) console.log('Stripe sandbox payment recovery running.');
  else if (staging) console.log('Payment recovery is paused. Set the Stripe sandbox API key on the worker.');
  while (!shutdown.signal.aborted) {
    try {
      if (stripe) await checkDuePayments(stripe);
      await reportCheck(stripe ? 'ok' : 'paused');
    } catch {
      console.error('Payment recovery could not update orders. Check PostgreSQL and migrations.');
      await reportCheck('failed');
    }
    await setTimeout(30_000, undefined, { signal: shutdown.signal }).catch(() => {});
  }
}

async function maintainEmailRecords() {
  while (!shutdown.signal.aborted) {
    try {
      await pruneCustomerAccessRequests();
      if (process.env.REDACT_EXPIRED_MAIL_LINKS === '1') await redactExpiredMailLinks();
    } catch { console.error('Could not maintain email records. Check PostgreSQL.'); }
    await setTimeout(300_000, undefined, { signal: shutdown.signal }).catch(() => {});
  }
}

try {
  appOrigin();
  if (staging) {
    // A malformed allowlist must not turn queued messages into delivery failures.
    validateStagingMailSettings();
  } else if (process.env.LOCAL_CATALOG !== '1') throw new Error('Enable LOCAL_CATALOG=1 first.');
  if (watching) console.log('Email worker running. Press Ctrl+C to stop.');
  await Promise.all([processMail(), watching ? watchPayments() : undefined, watching ? maintainEmailRecords() : undefined]);
} finally { await db.end(); }
