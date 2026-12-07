import { smallForm } from '../../../lib/http-form';
import { customerLinkAvailable } from '../../../lib/customers';
import { isShopRuntime, shopHeaders } from '../../../lib/security';
export async function POST(request: Request) {
  if (!isShopRuntime() || !shopHeaders(request.headers, true)) return new Response(null, { status: 403 });
  try {
    const form = await smallForm(request);
    return Response.json({ valid: await customerLinkAvailable(form.get('token'), form.get('purpose')) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return new Response(null, { status: 503 }); }
}
