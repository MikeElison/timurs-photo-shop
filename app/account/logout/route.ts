import { cookies } from 'next/headers';
import { CUSTOMER_COOKIE, revokeCustomerSession } from '../../../lib/customers';
import { appOrigin, isShopRuntime, shopHeaders } from '../../../lib/security';
export async function POST(request: Request) {
  if (!isShopRuntime() || !shopHeaders(request.headers, true)) return new Response(null, { status: 403 });
  const jar = await cookies();
  await revokeCustomerSession(jar.get(CUSTOMER_COOKIE)?.value);
  jar.delete(CUSTOMER_COOKIE);
  return Response.redirect(`${appOrigin()}/account/sign-in`, 303);
}
