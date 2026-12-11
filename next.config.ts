import type { NextConfig } from 'next';
import { MAX_ACTION_BODY_BYTES, MAX_PROXY_BODY_BYTES } from './lib/upload-limits';
const config: NextConfig = {
  serverExternalPackages: ['exiftool-vendored'],
  logging: {
    incomingRequests: {
      // Older outbox emails and active download URLs may still carry tokens.
      ignore: [/^\/(?:admin\/sign-in|purchases\/access)\?/, /^\/downloads\//, /^\/admin\/orders(?:\/export)?\?/],
    },
  },
  experimental: {
    proxyClientMaxBodySize: MAX_PROXY_BODY_BYTES,
    serverActions: { bodySizeLimit: MAX_ACTION_BODY_BYTES },
  },
};
export default config;
