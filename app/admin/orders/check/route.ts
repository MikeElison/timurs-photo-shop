import { orderFilters } from '../../../../lib/admin-orders';
import { requireAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { smallForm } from '../../../../lib/http-form';
import { parsePage } from '../../../../lib/pagination';
import { isStripeTestSessionId, queuePaymentCheck } from '../../../../lib/payment-recovery';
import { appOrigin } from '../../../../lib/security';
import { logAdminAction } from '../../../../lib/admin-audit';

export async function POST(request: Request) {
  const admin = await requireAdmin(true);

  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid payment check request.', { status: 400 }); }
  const orderId = form.get('orderId');
  if (typeof orderId !== 'string' || !isPhotoId(orderId)) return new Response('Invalid order reference.', { status: 400 });
  const session = form.get('sessionId');
  const candidate = typeof session === 'string' ? session.trim() : session;
  if (candidate !== null && !isStripeTestSessionId(candidate)) {
    return new Response('Enter a Stripe test Checkout Session ID starting with cs_test_.', { status: 400 });
  }

  const queued = await queuePaymentCheck(orderId, candidate);
  if (queued) logAdminAction('payment_check_queued', admin, orderId);
  const url = new URL('/admin/orders', appOrigin());
  const page = parsePage(form.get('page'));
  if (page > 1) url.searchParams.set('page', String(page));
  for (const [name, value] of Object.entries(orderFilters(Object.fromEntries(form)))) url.searchParams.set(name, value);
  url.searchParams.set('notice', queued ? 'queued' : 'unavailable');
  return Response.redirect(url, 303);
}
