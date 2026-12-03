import { smallForm } from '../../../lib/http-form';
import { isAccessPurpose, requestCustomerAccess } from '../../../lib/customers';
import { appOrigin, isLocalRuntime, localHeaders, normalizeEmail } from '../../../lib/security';
import { deliverOutbox } from '../../../lib/outbox';
import { isPhotoId } from '../../../lib/catalog-validation';

export async function POST(request: Request) {
  if (!isLocalRuntime() || !localHeaders(request.headers, true)) return new Response(null, { status: 403 });
  let destination = '/account/sign-in';
  let result;
  let requestId = '';
  try {
    const form = await smallForm(request), purpose = form.get('purpose');
    if (!isAccessPurpose(purpose)) return new Response('Invalid request.', { status: 400 });
    if (purpose === 'recover') destination = '/purchases/recover';
    const id = form.get('requestId');
    if (typeof id === 'string' && isPhotoId(id)) requestId = id;
    result = await requestCustomerAccess(normalizeEmail(form.get('email')), purpose);
    if (!result.blocked) await deliverOutbox();
  } catch { return Response.redirect(`${appOrigin()}${destination}?message=unavailable`, 303); }
  // Eligibility is never disclosed. Throttling applies to unknown addresses too.
  const next = new URL('/account/email-sent', appOrigin());
  next.searchParams.set('retryAt', String(result.retryAt));
  if (result.blocked) next.searchParams.set('limited', result.limit);
  if (requestId) next.searchParams.set('requestId', requestId);
  const response = new Response(null, { status: 303, headers: { Location: next.toString(), 'Cache-Control': 'private, no-store' } });
  if (result.blocked) response.headers.set('Retry-After', String(Math.max(1, Math.ceil((result.retryAt - Date.now()) / 1000))));
  return response;
}
