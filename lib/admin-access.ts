import 'server-only';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { db } from './db';
import { hashToken, validToken, isShopRuntime, shopHeaders } from './security';
import { cache } from 'react';
export const currentAdmin = cache(async () => {
  if (!isShopRuntime()) return undefined;
  const token = (await cookies()).get('timurs_admin')?.value;
  if (!validToken(token)) return undefined;
  const session = await db.query('SELECT email FROM admin_sessions WHERE token_hash=$1 AND expires_at>now()', [hashToken(token)]);
  return session.rows[0]?.email as string | undefined;
});
export async function requireAdmin(mutation = false) {
  if (!isShopRuntime() || !shopHeaders(await headers(), mutation)) notFound();
  const email = await currentAdmin();
  if (!email) redirect('/admin/sign-in');
  return email;
}
