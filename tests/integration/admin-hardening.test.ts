import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { TOTP } from 'otpauth';
import { db } from '../../lib/db';
import { redeemAdminLogin } from '../../lib/auth';
import { decryptAuthenticator, encryptAuthenticator, newAuthenticatorSecret } from '../../lib/admin-mfa';
import { hashToken, newToken } from '../../lib/security';

after(() => db.end());

test('administrator inactivity is enforced without extending sessions on passive worker checks', async () => {
  const email = 'idle-session@example.invalid', token = newToken(), hash = hashToken(token);
  const headers = { Cookie: `timurs_admin=${token}` };
  const open = (path: string) => fetch(testOrigin + path, { headers, redirect: 'manual' });
  const activity = async () => (await db.query<{ last_active_at: Date }>('SELECT last_active_at FROM admin_sessions WHERE token_hash=$1', [hash])).rows[0].last_active_at;
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query(`INSERT INTO admin_sessions(token_hash,email,expires_at,last_active_at)
      VALUES($1,$2,now()+interval '1 hour',now()-interval '25 minutes')`, [hash, email]);
    const before = await activity();
    assert.equal((await open('/admin/mail/status')).status, 200);
    assert.equal((await activity()).getTime(), before.getTime());
    const nextPrefetch = await fetch(testOrigin + '/admin', { headers: { ...headers, RSC: '1', 'Next-Router-Prefetch': '1' } });
    assert.equal(nextPrefetch.status, 200);
    assert.equal((await activity()).getTime(), before.getTime());
    const browserPrefetch = await fetch(testOrigin + '/admin', { headers: { ...headers, 'Sec-Purpose': 'prefetch;prerender' } });
    assert.equal(browserPrefetch.status, 200);
    assert.equal((await activity()).getTime(), before.getTime());
    assert.equal((await open('/admin')).status, 200);
    assert.ok((await activity()) > before);

    await db.query("UPDATE admin_sessions SET last_active_at=now()-interval '31 minutes' WHERE token_hash=$1", [hash]);
    assert.equal((await open('/admin/mail/status')).status, 307);
    assert.equal((await open('/admin')).status, 307);
  } finally { await db.query('DELETE FROM administrators WHERE email=$1', [email]); }
});

test('admin authenticators bind to one administrator, limit guesses, and reject reused codes', async () => {
  const email = 'authenticator-fixture@example.invalid';
  const requireBefore = process.env.ADMIN_MFA_REQUIRED, keyBefore = process.env.ADMIN_MFA_ENCRYPTION_KEY;
  process.env.ADMIN_MFA_REQUIRED = '1';
  process.env.ADMIN_MFA_ENCRYPTION_KEY = 'd'.repeat(64);
  const key = newAuthenticatorSecret();
  const totp = new TOTP({ secret: key });
  const makeLink = async () => {
    const token = newToken();
    await db.query("INSERT INTO admin_login_tokens(token_hash,email,expires_at) VALUES($1,$2,now()+interval '10 minutes')", [hashToken(token), email]);
    return token;
  };
  try {
    const encrypted = encryptAuthenticator(key, email);
    assert.equal(decryptAuthenticator(encrypted, email), key);
    assert.throws(() => decryptAuthenticator(encrypted, 'other@example.invalid'));
    await db.query('INSERT INTO administrators(email,authenticator_secret) VALUES($1,$2)', [email, encrypted]);
    const first = await makeLink(), second = await makeLink();
    for (let i = 0; i < 5; i++) assert.equal(await redeemAdminLogin(i % 2 ? first : second), undefined);
    assert.equal(await redeemAdminLogin(first, totp.generate()), undefined, 'A valid code must wait until the retry window ends');
    await db.query("UPDATE administrators SET authenticator_retry_at=now()-interval '1 second' WHERE email=$1", [email]);
    const code = totp.generate();
    const sessions = (await Promise.all([redeemAdminLogin(first, code), redeemAdminLogin(second, code)])).filter(Boolean);
    assert.equal(sessions.length, 1);
    const { rows: [session] } = await db.query('SELECT authenticator_verified FROM admin_sessions WHERE email=$1', [email]);
    assert.equal(session.authenticator_verified, true);
    assert.equal(await redeemAdminLogin(await makeLink(), code), undefined);
  } finally {
    if (requireBefore === undefined) delete process.env.ADMIN_MFA_REQUIRED;
    else process.env.ADMIN_MFA_REQUIRED = requireBefore;
    if (keyBefore === undefined) delete process.env.ADMIN_MFA_ENCRYPTION_KEY;
    else process.env.ADMIN_MFA_ENCRYPTION_KEY = keyBefore;
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
  }
});
