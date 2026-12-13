import 'server-only';
import type { PoolClient } from 'pg';
import { queueMail } from './queue-mail';
import { db } from './db';
import { appOrigin, hashToken, newToken, normalizeEmail, validToken } from './security';
import { ACCESS_COOLDOWN_SECONDS, accessRequestLimit, type AccessRequestResult, type AccessScope } from './access-throttle';
import { ORDER_PAGE_SIZE, pageOf, parsePage } from './pagination';

export type AccessPurpose = 'register' | 'login' | 'recover';
export function isAccessPurpose(value: unknown): value is AccessPurpose {
  return value === 'register' || value === 'login' || value === 'recover';
}
export const CUSTOMER_COOKIE = 'timurs_customer';
export const ACCOUNT_SECONDS = 8 * 3600;
export const GUEST_SECONDS = 30 * 60;

export async function pruneCustomerAccessRequests(client: Pick<PoolClient, 'query'> = db) {
  await client.query("DELETE FROM customer_access_requests WHERE created_at<=now()-interval '1 hour'");
}

export async function requestCustomerAccess(address: string, requestedPurpose: AccessPurpose, sourceHash?: string): Promise<AccessRequestResult> {
  const email = normalizeEmail(address);
  if (!isAccessPurpose(requestedPurpose)) throw new Error('Invalid access purpose.');
  const client = await db.connect();
  const scope = requestedPurpose === 'recover' ? 'recovery' : 'account';
  try {
    await client.query('BEGIN');
    // Serialize quota checks across instances before reserving an outgoing request.
    await client.query('SELECT pg_advisory_xact_lock(731983)');
    await pruneCustomerAccessRequests(client);
    await client.query('DELETE FROM customer_email_tokens WHERE expires_at<=now()');
    await client.query('DELETE FROM customer_sessions WHERE expires_at<=now()');
    const now = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
    const recent = await client.query<{ email_hash: string; created_at: Date; scope: AccessScope; source_hash: string | null }>(
      "SELECT email_hash,created_at,scope,source_hash FROM customer_access_requests WHERE created_at>$1::timestamptz-interval '1 hour'", [now]);
    const limit = accessRequestLimit(recent.rows.map(row => ({ emailHash: row.email_hash, createdAt: row.created_at.getTime(),
      scope: row.scope, sourceHash: row.source_hash })), hashToken(email), now.getTime(), { scope, sourceHash });
    if (limit) {
      await client.query('COMMIT'); return { blocked: true, ...limit };
    }
    await client.query('INSERT INTO customer_access_requests(email_hash,created_at,scope,source_hash) VALUES($1,$2,$3,$4)', [hashToken(email), now, scope, sourceHash ?? null]);
    const hasAccount = requestedPurpose !== 'recover' &&
      Boolean((await client.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount);
    const purpose = requestedPurpose === 'register' && hasAccount ? 'login' : requestedPurpose;
    const eligible = purpose === 'recover'
      ? (await client.query("SELECT 1 FROM orders WHERE email=$1 AND status='paid' AND archived_at IS NULL LIMIT 1", [email])).rowCount
      : purpose === 'register' || hasAccount;
    if (eligible) {
      const token = newToken();
      await client.query("INSERT INTO customer_email_tokens(token_hash,email,purpose,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')", [hashToken(token), email, purpose]);
      const action = purpose === 'register' ? 'Verify your email to create an account' : purpose === 'login' ? 'Sign in to your account' : 'Access your purchases without an account';
      // Fragments stay in the browser rather than appearing in HTTP request URLs.
      const link = `${appOrigin()}/account/confirm#token=${token}&purpose=${purpose}`;
      const subject = purpose === 'register' ? 'Verify your email for Timurs Photography' : purpose === 'login' ? 'Your sign-in link for Timurs Photography' : 'Your purchase-access link for Timurs Photography';
      await queueMail(client, {
        dedupeKey: `customer:${hashToken(token)}`, recipient: email, subject,
        body: `Timurs Photography\n\n${action}\n\nOpen ${link}\n${purpose === 'register' ? 'On the page, choose "Create my account" to finish verification and registration.' : 'Then confirm access.'} This private link expires in 30 minutes and works once. Use a new email link each time you sign in.\n${purpose === 'recover' ? 'No customer account will be created. Guest access lasts 30 minutes; you can request another email later.' : 'Account sign-in lasts eight hours. Registration is optional; guest checkout remains available.'}\nIf you did not request this, ignore this email.`,
        validForSeconds: 1800,
      });
    }
    await client.query('COMMIT');
    return { blocked: false, retryAt: now.getTime() + ACCESS_COOLDOWN_SECONDS * 1000, limit: 'cooldown' };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

// A non-consuming check for the confirmation screen. Verification still checks
// atomically on POST, so an intervening redemption cannot make a link reusable.
export async function customerLinkAvailable(token: unknown, purpose: unknown) {
  if (!validToken(token) || !isAccessPurpose(purpose)) return false;
  const result = await db.query('SELECT 1 FROM customer_email_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>now()', [hashToken(token), purpose]);
  return Boolean(result.rowCount);
}

export async function redeemCustomerAccess(token: unknown, purpose: unknown) {
  if (!validToken(token) || !isAccessPurpose(purpose)) return undefined;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('DELETE FROM customer_email_tokens WHERE token_hash=$1 AND purpose=$2 AND expires_at>now() RETURNING email', [hashToken(token), purpose]);
    if (!result.rowCount) { await client.query('COMMIT'); return undefined; }
    const email = result.rows[0].email as string;
    if (purpose === 'register') await client.query('INSERT INTO customer_accounts(email) VALUES($1) ON CONFLICT(email) DO NOTHING', [email]);
    if (purpose === 'login' && !(await client.query('SELECT 1 FROM customer_accounts WHERE email=$1', [email])).rowCount) {
      await client.query('COMMIT'); return undefined;
    }
    const session = newToken(), kind = purpose === 'recover' ? 'guest' : 'account';
    const maxAge = kind === 'guest' ? GUEST_SECONDS : ACCOUNT_SECONDS;
    await client.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 second')", [hashToken(session), email, kind, maxAge]);
    await client.query('COMMIT');
    return { session, maxAge };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function customerIdentity(token: unknown) {
  if (!validToken(token)) return undefined;
  const result = await db.query(`SELECT s.email,s.kind FROM customer_sessions s
    WHERE s.token_hash=$1 AND s.expires_at>now()
    AND (s.kind='guest' OR EXISTS(SELECT 1 FROM customer_accounts c WHERE c.email=s.email))`, [hashToken(token)]);
  return result.rows[0] as { email: string; kind: 'guest' | 'account' } | undefined;
}

export async function customerPurchases(token: unknown, requestedPage = 1) {
  const identity = await customerIdentity(token);
  if (!identity) return undefined;
  // Email comes ONLY from the verified session, never a query/form parameter.
  // This includes past guest purchases and new purchases without changing their snapshots.
  const page = parsePage(requestedPage);
  const result = await db.query(`SELECT o.id,o.photo_title,o.licence,o.licence_terms,o.currency,o.amount,o.paid_at,
    p.retired_at IS NULL AS can_download FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE o.email=$1 AND o.status='paid' AND o.archived_at IS NULL
    ORDER BY o.paid_at DESC,o.id LIMIT $2 OFFSET $3`, [identity.email, ORDER_PAGE_SIZE + 1, (page - 1) * ORDER_PAGE_SIZE]);
  const resultPage = pageOf(result.rows, page, ORDER_PAGE_SIZE);
  return { ...identity, orders: resultPage.items, page, hasNext: resultPage.hasNext };
}

export async function customerDownload(token: unknown, orderId: unknown) {
  if (typeof orderId !== 'string' || !/^[0-9a-f-]{36}$/.test(orderId)) return undefined;
  const identity = await customerIdentity(token);
  if (!identity) return undefined;
  const download = newToken();
  const result = await db.query(`INSERT INTO download_tokens(token_hash,order_id,expires_at)
    SELECT $1,o.id,now()+interval '5 minutes' FROM orders o JOIN photos p ON p.id=o.photo_id
    WHERE o.id=$2 AND o.email=$3 AND o.status='paid' AND p.retired_at IS NULL
    RETURNING order_id`, [hashToken(download), orderId, identity.email]);
  return result.rowCount ? download : undefined;
}

export async function revokeCustomerSession(token: unknown) {
  if (validToken(token)) await db.query('DELETE FROM customer_sessions WHERE token_hash=$1', [hashToken(token)]);
}
