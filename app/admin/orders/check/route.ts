import { adminSearch } from '../../../../lib/admin-search';
import { requireAdmin } from '../../../../lib/admin-access';
import { isPhotoId } from '../../../../lib/catalog-validation';
import { smallForm } from '../../../../lib/http-form';
import { parsePage } from '../../../../lib/pagination';
import { queuePaymentCheck } from '../../../../lib/payment-recovery';
import { appOrigin } from '../../../../lib/security';

export async function POST(request: Request) {
  await requireAdmin(true);

  let form;
  try { form = await smallForm(request); }
  catch { return new Response('Invalid payment check request.', { status: 400 }); }
  const orderId = form.get('orderId');
  if (typeof orderId !== 'string' || !isPhotoId(orderId)) return new Response('Invalid order reference.', { status: 400 });

  const queued = await queuePaymentCheck(orderId);
  const url = new URL('/admin/orders', appOrigin());
  const page = parsePage(form.get('page'));
  if (page > 1) url.searchParams.set('page', String(page));
  if (form.get('filter') === 'attention') url.searchParams.set('filter', 'attention');
  const q = adminSearch(form.get('q'));
  if (q) url.searchParams.set('q', q);
  url.searchParams.set('notice', queued ? 'queued' : 'unavailable');
  return Response.redirect(url, 303);
}
