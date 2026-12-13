import { previewWidths } from '../../../lib/responsive-previews';
import { findUploadedPreview } from '../../../lib/catalog';
import { requireAdmin } from '../../../lib/admin-access';
import { storageFailureKind } from '../../../lib/object-storage';
import { readPreview } from '../../../lib/photo-storage';
import { isStagingRuntime, shopHeaders } from '../../../lib/security';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'private, no-store' };

function unavailable(request: Request, failure: ReturnType<typeof storageFailureKind> | 'database') {
  const correlation = request.headers.get('cf-ray') ?? request.headers.get('rndr-id') ?? '';
  console.warn('Photo preview unavailable.', { failure, requestId: /^[A-Za-z0-9-]{1,80}$/.test(correlation) ? correlation : undefined });
  return new Response(null, { status: failure === 'missing' ? 404 : 503, headers: noStore });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (isStagingRuntime() && !shopHeaders(request.headers)) return new Response(null, { status: 404, headers: noStore });
  const { id } = await params;
  let photo;
  try { photo = await findUploadedPreview(id); }
  catch { return unavailable(request, 'database'); }
  if (!photo) return new Response(null, { status: 404, headers: noStore });
  if (!photo.published) await requireAdmin(false, { passive: true });
  const requested = new URL(request.url).searchParams.get('size');
  const variant = photo.responsivePreview && previewWidths(photo.width, photo.height).find(item => String(item.size) === requested);
  if (requested !== null && !variant) return new Response(null, { status: 404, headers: noStore });
  try {
    const bytes = await readPreview(id, photo.storage, variant ? variant.size : undefined);
    const body = bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
    return new Response(body, {
      headers: { ...noStore, 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (error) { return unavailable(request, storageFailureKind(error)); }
}
