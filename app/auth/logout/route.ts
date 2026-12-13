import { cookies } from 'next/headers';
import { db } from '../../../lib/db';
import { appOrigin, isShopRuntime, shopHeaders, hashToken, validToken } from '../../../lib/security';
import { logAdminAction } from '../../../lib/admin-audit';
export async function POST(request: Request) {
  if (!isShopRuntime() || !shopHeaders(request.headers,true)) return new Response(null,{status:403});
  const jar = await cookies(); const token=jar.get('timurs_admin')?.value;
  if (validToken(token)) {
    const { rows: [session] } = await db.query<{ email: string }>(
      'DELETE FROM admin_sessions WHERE token_hash=$1 RETURNING email', [hashToken(token)]);
    if (session) logAdminAction('sign_out', session.email);
  }
  jar.delete('timurs_admin');
  return Response.redirect(`${appOrigin()}/admin/sign-in`,303);
}
