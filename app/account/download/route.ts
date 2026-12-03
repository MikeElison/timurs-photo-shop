import { cookies } from 'next/headers';
import { CUSTOMER_COOKIE, customerDownload } from '../../../lib/customers';
import { smallForm } from '../../../lib/http-form';
import { appOrigin, isLocalRuntime, localHeaders } from '../../../lib/security';
export async function POST(request: Request) {
  if (!isLocalRuntime() || !localHeaders(request.headers, true)) return new Response(null, { status: 403 });
  let token;
  try { token = await customerDownload((await cookies()).get(CUSTOMER_COOKIE)?.value, (await smallForm(request)).get('orderId')); }
  catch { return new Response('Invalid download request.', { status: 400 }); }
  if (!token) return new Response('Purchase access is unavailable. Sign in or request a fresh access email.', { status: 404 });
  return Response.redirect(`${appOrigin()}/downloads/${token}`, 303);
}
