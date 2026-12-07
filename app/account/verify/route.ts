import { cookies } from 'next/headers';
import { smallForm } from '../../../lib/http-form';
import { CUSTOMER_COOKIE, isAccessPurpose, redeemCustomerAccess, revokeCustomerSession } from '../../../lib/customers';
import { appOrigin, isShopRuntime, isStagingRuntime, shopHeaders } from '../../../lib/security';

export async function POST(request: Request) {
  if (!isShopRuntime() || !shopHeaders(request.headers, true)) return new Response(null, { status: 403 });
  let result;
  let purpose;
  try {
    const form = await smallForm(request);
    purpose = form.get('purpose');
    result = await redeemCustomerAccess(form.get('token'), purpose);
  } catch { return new Response('Access is unavailable. Request a new email and try again.', { status: 503 }); }
  if (!result) return Response.redirect(`${appOrigin()}/account/link-unavailable?purpose=${isAccessPurpose(purpose) ? purpose : 'login'}`, 303);
  const jar = await cookies();
  await revokeCustomerSession(jar.get(CUSTOMER_COOKIE)?.value);
  jar.set(CUSTOMER_COOKIE, result.session, { httpOnly: true, sameSite: 'strict', secure: isStagingRuntime(), path: '/', maxAge: result.maxAge });
  return Response.redirect(`${appOrigin()}/account`, 303);
}
