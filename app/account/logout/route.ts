import { cookies } from 'next/headers';
import { CUSTOMER_COOKIE, revokeCustomerSession } from '../../../lib/customers';
import { appOrigin, isLocalRuntime, localHeaders } from '../../../lib/security';
export async function POST(request: Request) {
  if (!isLocalRuntime() || !localHeaders(request.headers, true)) return new Response(null, { status: 403 });
  const jar = await cookies();
  await revokeCustomerSession(jar.get(CUSTOMER_COOKIE)?.value);
  jar.delete(CUSTOMER_COOKIE);
  return Response.redirect(`${appOrigin()}/account/sign-in`, 303);
}
