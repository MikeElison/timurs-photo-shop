import { originalInfo, readOriginal } from './photo-storage';
import { downloadEntitlement, startDownload } from './download-entitlement';
import { isShopRuntime, shopHeaders, validToken } from './security';
import { isPhotoId } from './catalog-validation';
import { downloadExtension, rawFormat } from './photo-metadata';
import { contentRange, parseByteRange, resolveByteRange, type OriginalRange } from './download-range';

const privateHeaders = {
  'Cache-Control': 'private, no-store, no-transform',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export async function downloadResponse(method: string | undefined, requestHeaders: Headers, token: unknown) {
  const missing = () => new Response(null, { status: 404, headers: privateHeaders });
  if (!isShopRuntime() || !shopHeaders(requestHeaders)) return missing();
  if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405, headers: { ...privateHeaders, Allow: 'GET, HEAD' } });
  if (!validToken(token)) return missing();
  const head = method === 'HEAD';
  let order;
  try { order = await downloadEntitlement(token); }
  catch { return new Response(head ? null : 'Downloads are temporarily unavailable. Try again.', { status: 503, headers: privateHeaders }); }
  if (!order || !isPhotoId(order.photo_id)) return missing();

  const requested = head ? undefined : parseByteRange(requestHeaders.get('range'));
  const raw = rawFormat('.' + order.original_format);
  const downloadHeaders = ({ type, size, etag }: { type: string; size?: number; etag?: string }) => ({
    ...privateHeaders,
    'Accept-Ranges': 'bytes',
    'Content-Type': raw ? 'application/octet-stream' : type === 'image/png' ? 'image/png' : 'image/jpeg',
    'Content-Disposition': `attachment; filename="timurs-${order.id}.${downloadExtension(raw ?? (type === 'image/png' ? 'png' : 'jpeg'))}"`,
    ...(size !== undefined && { 'Content-Length': String(size) }),
    ...(etag && { ETag: etag }),
  });

  let body: ReadableStream<Uint8Array> | undefined;
  try {
    let range: OriginalRange | undefined;
    if (head || requested) {
      const info = await originalInfo(order.photo_id, order.storage);
      if (!requested) return new Response(null, { headers: downloadHeaders(info) });
      const ifRange = requestHeaders.get('if-range');
      // A matching strong validator lets the client append bytes to the same representation.
      if (ifRange === null || (info.etag?.startsWith('"') && ifRange === info.etag)) {
        const bytes = resolveByteRange(requested, info.size);
        if (!bytes) return new Response(null, { status: 416, headers: {
          ...privateHeaders, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${info.size}`,
        } });
        range = { ...bytes, total: info.size, etag: info.etag };
      }
    }
    const original = await readOriginal(order.photo_id, order.storage, range);
    body = original.body;
    if (!order.started_at && !await startDownload(token)) {
      await body.cancel().catch(() => {});
      return missing();
    }
    return new Response(body, {
      status: range ? 206 : 200,
      headers: { ...downloadHeaders(original), ...(range && { 'Content-Range': contentRange(range) }) },
    });
  } catch {
    await body?.cancel().catch(() => {});
    return new Response(head ? null : 'Original unavailable. Contact the seller.', { status: 404, headers: privateHeaders });
  }
}
