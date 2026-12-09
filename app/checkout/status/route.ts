import { isPhotoId } from '../../../lib/catalog-validation';
import { db } from '../../../lib/db';
import { smallForm } from '../../../lib/http-form';
import { isShopRuntime, shopHeaders } from '../../../lib/security';

export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!isShopRuntime() || !shopHeaders(request.headers, true)) return new Response(null, { status: 403, headers });
  let attempt;
  try { attempt = (await smallForm(request)).get('attempt'); }
  catch { return new Response(null, { status: 400, headers }); }
  if (typeof attempt !== 'string' || !isPhotoId(attempt)) return new Response(null, { status: 404, headers });

  // The opaque attempt ID arrives in the redirect fragment. This endpoint
  // reports only status and never grants access or returns order details.
  const { rows: [order] } = await db.query(
    'SELECT o.status, p.retired_at FROM orders o JOIN photos p ON p.id=o.photo_id WHERE o.checkout_attempt_id=$1', [attempt],
  );
  if (!order) return new Response(null, { status: 404, headers });
  const status = order.status === 'paid' && order.retired_at ? 'retired' : order.status === 'paid' || order.status === 'expired'
    ? order.status : 'pending';
  return Response.json({ status }, { headers });
}
