import type { NextConfig } from 'next';
import { MAX_ACTION_BODY_BYTES, MAX_PROXY_BODY_BYTES } from './lib/upload-limits';
const config: NextConfig = {
  serverExternalPackages: ['exiftool-vendored'],
  // Keep router prefetch headers available to Proxy for admin session activity checks.
  skipProxyUrlNormalize: true,
  async rewrites() { return [{ source: '/downloads/:token', destination: '/api/downloads/:token' }]; },
  logging: {
    incomingRequests: {
      // Keep access tokens and searched email addresses out of development request logs.
      ignore: [/^\/(?:admin\/sign-in|purchases\/access)\?/, /^\/(?:api\/)?downloads\//, /^\/admin\/(?:orders(?:\/export)?|mail)\/?\?/],
    },
  },
  experimental: {
    proxyClientMaxBodySize: MAX_PROXY_BODY_BYTES,
    serverActions: { bodySizeLimit: MAX_ACTION_BODY_BYTES },
  },
};
export default config;
