import nextEnv from '@next/env';
import pg from 'pg';
import { createInterface } from 'node:readline/promises';
import { authenticatorStep, encryptAuthenticator, newAuthenticatorSecret } from '../lib/admin-mfa';
import { normalizeEmail, validToken } from '../lib/security';
import { dbConfig } from './local-db-config.mjs';
import { stagingDatabase } from './staging-config.mjs';

const args = process.argv.slice(2);
const staging = args[0] === '--staging';
if (args.length !== (staging ? 2 : 1)) throw new Error('Usage: npm run admin:mfa -- [--staging] your-email@example.com');
if (!staging && process.env.STAGING_MODE !== '1') nextEnv.loadEnvConfig(process.cwd(), true);
if (staging !== (process.env.STAGING_MODE === '1')) throw new Error('Use the matching local or staging environment.');
if (!validToken(process.env.ADMIN_MFA_ENCRYPTION_KEY)) throw new Error('Set ADMIN_MFA_ENCRYPTION_KEY before enrolment.');
if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run this in a private, interactive terminal.');
const email = normalizeEmail(args.at(-1));
const client = new pg.Client(staging ? stagingDatabase() : dbConfig);
await client.connect();
try {
  const { rowCount } = await client.query('SELECT 1 FROM administrators WHERE email=$1', [email]);
  if (!rowCount) throw new Error('Authorise the administrator with admin:add first.');
  const secret = newAuthenticatorSecret();
  console.log('Add a time-based entry in your authenticator app using this setup key. Keep it private.');
  console.log(secret);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let step;
  try {
    const code = await terminal.question('Enter the current six-digit code, or press Return to cancel: ');
    step = authenticatorStep(code.trim(), secret, Date.now());
  } finally { terminal.close(); }
  if (step === undefined) throw new Error('Enrolment cancelled. Run the command again to try a fresh setup key.');

  await client.query('BEGIN');
  try {
    const result = await client.query(`UPDATE administrators SET authenticator_secret=$2,authenticator_last_step=$3,
      authenticator_failures=0,authenticator_retry_at=NULL WHERE email=$1`, [email, encryptAuthenticator(secret, email), step]);
    if (!result.rowCount) throw new Error('Administrator access was removed during enrolment.');
    await client.query('DELETE FROM admin_sessions WHERE email=$1', [email]);
    await client.query('DELETE FROM admin_login_tokens WHERE email=$1', [email]);
    await client.query('COMMIT');
    console.log('Authenticator saved. Request a new sign-in link and use the next code shown by the app.');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
} finally { await client.end(); }
