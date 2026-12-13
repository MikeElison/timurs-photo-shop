import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { db } from './db';
import { adminAuthenticatorRequired, hashToken, validToken, isShopRuntime, shopHeaders } from './security';
import { cache } from 'react';

const activeSession = `token_hash=$1 AND expires_at>now() AND last_active_at>now()-interval '30 minutes'
  AND (NOT $2::boolean OR authenticator_verified)`;

export const currentAdmin = cache(async (recordActivity = false) => {
  if (!isShopRuntime()) return undefined;
  const token = (await cookies()).get('timurs_admin')?.value;
  if (!validToken(token)) return undefined;
  const session = await db.query(recordActivity ? `WITH active AS (
      SELECT token_hash,email FROM admin_sessions WHERE ${activeSession}
    ), refreshed AS (
      UPDATE admin_sessions s SET last_active_at=now() FROM active
      WHERE s.token_hash=active.token_hash AND s.last_active_at<=now()-interval '1 minute'
    ) SELECT email FROM active` : `SELECT email FROM admin_sessions WHERE ${activeSession}`, [hashToken(token), adminAuthenticatorRequired()]);
  return session.rows[0]?.email as string | undefined;
});
export async function requireAdmin(mutation = false, { passive = false } = {}) {
  const request = await headers();
  if (!isShopRuntime() || !shopHeaders(request, mutation)) notFound();
  const prefetch = request.get('x-timurs-prefetch') === '1';
  const email = await currentAdmin(mutation || (!passive && !prefetch));
  if (!email) redirect('/admin/sign-in');
  return email;
}
