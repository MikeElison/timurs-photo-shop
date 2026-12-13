import { queueMail } from './queue-mail';
import { db } from './db';
import type { PoolClient } from 'pg';
import { newToken, hashToken, validToken, appOrigin, adminAuthenticatorRequired } from './security';
import { authenticatorStep, decryptAuthenticator } from './admin-mfa';
import { logAdminAction } from './admin-audit';
export async function requestAdminLogin(email: string) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const admin = await client.query('SELECT email FROM administrators WHERE email=$1 FOR UPDATE', [email]);
    if (!admin.rowCount) { await client.query('COMMIT'); return; }
    const recent = await client.query('SELECT count(*)::int AS count FROM admin_login_tokens WHERE email=$1 AND created_at>now()-interval \'15 minutes\'', [email]);
    if (recent.rows[0].count >= 5) { await client.query('COMMIT'); return; }
    const token = newToken();
    await client.query("INSERT INTO admin_login_tokens(token_hash,email,expires_at) VALUES($1,$2,now()+interval '10 minutes')", [hashToken(token), email]);
    await queueMail(client, {
      dedupeKey: `login:${hashToken(token)}`, recipient: email, subject: 'Your Timurs administrator sign-in link',
      body: `Open ${appOrigin()}/admin/sign-in#token=${token}\nThen confirm sign-in. This link expires in 10 minutes and works once. If you did not request it, ignore this email.`,
      validForSeconds: 600,
    });
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
const authenticatorMaxFailures = 5;

async function confirmAuthenticator(client: PoolClient, tokenHash: string, code: unknown) {
  // Lock the administrator so parallel requests cannot use the same code or split the retry budget.
  const { rows: [admin] } = await client.query<{ email: string; authenticator_secret: string | null;
    authenticator_last_step: string | null; authenticator_failures: number; authenticator_retry_at: Date | null }>(`
    SELECT a.email,a.authenticator_secret,a.authenticator_last_step,a.authenticator_failures,a.authenticator_retry_at
    FROM admin_login_tokens t JOIN administrators a ON a.email=t.email
    WHERE t.token_hash=$1 AND t.expires_at>clock_timestamp() FOR UPDATE OF a`, [tokenHash]);
  if (!admin?.authenticator_secret) return false;
  const { rows: [active] } = await client.query<{ checked_at: Date }>(`SELECT clock_timestamp() AS checked_at
    FROM admin_login_tokens WHERE token_hash=$1 AND email=$2 AND expires_at>clock_timestamp()`, [tokenHash, admin.email]);
  if (!active) return false;

  const now = active.checked_at.getTime();
  const retryUntil = admin.authenticator_retry_at?.getTime() ?? 0;
  const failures = retryUntil > now ? admin.authenticator_failures : 0;
  if (failures >= authenticatorMaxFailures) return false;
  const step = authenticatorStep(code, decryptAuthenticator(admin.authenticator_secret, admin.email), now);
  if (step === undefined || (admin.authenticator_last_step !== null && step <= Number(admin.authenticator_last_step))) {
    await client.query(`UPDATE administrators SET authenticator_failures=$2,authenticator_retry_at=$3 WHERE email=$1`,
      [admin.email, failures + 1, new Date(failures ? retryUntil : now + 600_000)]);
    return false;
  }
  await client.query(`UPDATE administrators SET authenticator_last_step=$2,authenticator_failures=0,
    authenticator_retry_at=NULL WHERE email=$1`, [admin.email, step]);
  return true;
}

export async function redeemAdminLogin(token: unknown, code?: unknown) {
  if (!validToken(token)) return undefined;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const tokenHash = hashToken(token);
    const authenticatorRequired = adminAuthenticatorRequired();
    if (authenticatorRequired && !await confirmAuthenticator(client, tokenHash, code)) {
      await client.query('COMMIT'); return undefined;
    }
    const result = await client.query('DELETE FROM admin_login_tokens WHERE token_hash=$1 AND expires_at>clock_timestamp() RETURNING email', [tokenHash]);
    if (!result.rowCount) { await client.query('ROLLBACK'); return undefined; }
    const session = newToken();
    await client.query(`INSERT INTO admin_sessions(token_hash,email,expires_at,authenticator_verified)
      VALUES($1,$2,now()+interval '8 hours',$3)`, [hashToken(session), result.rows[0].email, authenticatorRequired]);
    await client.query('COMMIT');
    logAdminAction('sign_in', result.rows[0].email);
    return session;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
