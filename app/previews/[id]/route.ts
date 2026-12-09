import { previewWidths } from '../../../lib/responsive-previews';
import { findUploaded } from '../../../lib/catalog';
import { requireAdmin } from '../../../lib/admin-access';
import { readPreview } from '../../../lib/photo-storage';
import { isStagingRuntime, shopHeaders } from '../../../lib/security';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isStagingRuntime() && !shopHeaders(request.headers)) return new Response(null, { status: 404 });
  const { id } = await params;
  const photo = await findUploaded(id, false);
  if (!photo) return new Response(null, { status: 404 });
  if (!photo.published) await requireAdmin();
  const requested = new URL(request.url).searchParams.get('size');
  const variant = photo.responsivePreview && previewWidths(photo.width, photo.height).find(item => String(item.size) === requested);
  if (requested !== null && !variant) return new Response(null, { status: 404 });
  try {
    const bytes = await readPreview(id, photo.storage, variant ? variant.size : undefined);
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return new Response(null, { status: 404 }); }
}
