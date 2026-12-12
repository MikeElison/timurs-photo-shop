import { NextResponse, type NextRequest } from 'next/server';
import { hasStagingAccess, isStagingRuntime, shopHeaders } from './lib/security';
import { stagingAccess } from './scripts/staging-config.mjs';

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'strict-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};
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
        status: 401, headers: { ...privateHeaders, 'WWW-Authenticate': 'Basic realm="Timurs Photography staging", charset="UTF-8"' },
      });
    }
    if (request.method === 'POST' && (pathname === '/admin/photos/new' || pathname === '/admin/photos/direct-upload')) {
      const traceIds = ['cf-ray', 'rndr-id'].flatMap(name => {
        const id = request.headers.get(name);
        return id && /^[A-Za-z0-9-]{1,80}$/.test(id) ? [`${name}=${id}`] : [];
      });
      console.info(['Staging photo upload reached Next.js.', ...traceIds].join(' '));
    }
  } else {
    if (!testFeaturePath.test(pathname)) return NextResponse.next();
    if (process.env.NODE_ENV !== 'development' || process.env.LOCAL_CATALOG !== '1' || !shopHeaders(request.headers)) {
      return new NextResponse('Local test functionality is unavailable.', { status: 404 });
    }
  }
  const response = NextResponse.next();
  for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value);
  return response;
}

export const config = { matcher: ['/((?!_next/static/).*)'] };
