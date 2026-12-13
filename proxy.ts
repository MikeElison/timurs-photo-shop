import { NextResponse, type NextRequest } from 'next/server';
import { hasStagingAccess, isShopRuntime, isStagingRuntime, shopHeaders } from './lib/security';
import { stagingAccess } from './scripts/staging-config.mjs';
import { shopContentPolicy } from './lib/browser-security';

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'strict-origin',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
};
const stagingHeaders = { ...privateHeaders, 'Strict-Transport-Security': 'max-age=31536000' };
const testFeaturePath = /^\/(?:admin|auth|account|purchases|downloads|checkout|api\/downloads|api\/checkout|api\/stripe\/webhook)(?:\/|$)/;

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (process.env.STAGING_MODE === '1') {
    const stage = stagingAccess();
    if (!stage || !isStagingRuntime()) return new NextResponse('Staging configuration is unavailable.', { status: 503, headers: privateHeaders });
    if (request.headers.get('host') !== stage.host) return new NextResponse(null, { status: 404, headers: privateHeaders });
    const stripeWebhook = pathname === '/api/stripe/webhook' && request.method === 'POST';
    if (!stripeWebhook && !hasStagingAccess(request.headers)) {
      return new NextResponse('Private test shop. Enter your staging credentials.', {
        status: 401, headers: { ...stagingHeaders, 'WWW-Authenticate': 'Basic realm="Timurs Photography staging", charset="UTF-8"' },
      });
    }
    if (request.method === 'POST' && (pathname === '/admin/photos/new' || pathname === '/admin/photos/direct-upload')) {
      const traceIds = ['cf-ray', 'rndr-id'].flatMap(name => {
        const id = request.headers.get(name);
        return id && /^[A-Za-z0-9-]{1,80}$/.test(id) ? [`${name}=${id}`] : [];
      });
      console.info(['Staging photo upload reached Next.js.', ...traceIds].join(' '));
    }
  } else if (testFeaturePath.test(pathname) && (!isShopRuntime() || !shopHeaders(request.headers))) {
    return new NextResponse('Local test functionality is unavailable.', { status: 404, headers: privateHeaders });
  }
  if (!isShopRuntime()) {
    const response = NextResponse.next();
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  }
  const policy = shopContentPolicy(Buffer.from(crypto.randomUUID()).toString('base64'));
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  // Next.js hides its prefetch headers from route components. Value 4 is an actual navigation.
  const prefetch = ['1', '2', '3'].includes(headers.get('next-router-prefetch') ?? '') ||
    /\bprefetch\b/i.test(headers.get('sec-purpose') ?? headers.get('purpose') ?? '');
  headers.delete('x-timurs-prefetch');
  if (prefetch) headers.set('x-timurs-prefetch', '1');
  const response = NextResponse.next({ request: { headers } });
  for (const [name, value] of Object.entries(isStagingRuntime() ? stagingHeaders : privateHeaders)) response.headers.set(name, value);
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = { matcher: ['/((?!_next/static/).*)'] };
