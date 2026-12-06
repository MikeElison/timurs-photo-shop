import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { db } from './db';
import { hashToken, validToken, isLocalRuntime, localHeaders } from './security';
import { cache } from 'react';
export const currentAdmin = cache(async () => {
  if (!isLocalRuntime()) return undefined;
  const token = (await cookies()).get('timurs_admin')?.value;
  if (!validToken(token)) return undefined;
  const session = await db.query('SELECT email FROM admin_sessions WHERE token_hash=$1 AND expires_at>now()', [hashToken(token)]);
  return session.rows[0]?.email as string | undefined;
});
export async function requireLocalAdmin(mutation = false) {
  if (!isLocalRuntime() || !localHeaders(await headers(), mutation)) notFound();
  const email = await currentAdmin();
  if (!email) redirect('/admin/sign-in');
  return email;
}
