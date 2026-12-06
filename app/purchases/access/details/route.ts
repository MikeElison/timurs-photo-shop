import { smallForm } from '../../../../lib/http-form';
import { purchaseByToken } from '../../../../lib/orders';
import { isLocalRuntime, localHeaders } from '../../../../lib/security';

export async function POST(request: Request) {
  if (!isLocalRuntime() || !localHeaders(request.headers, true)) return new Response(null, { status: 403 });
  const headers = { 'Cache-Control': 'private, no-store' };
  let form;
  try { form = await smallForm(request); }
  catch { return new Response(null, { status: 400, headers }); }
  try {
    const order = await purchaseByToken(form.get('token'));
    return order ? Response.json(order, { headers }) : new Response(null, { status: 404, headers });
  } catch { return new Response(null, { status: 503, headers }); }
}
