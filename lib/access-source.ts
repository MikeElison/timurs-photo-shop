import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { validToken } from './security';

export function accessSourceHash(headers: Headers, env: Record<string, string | undefined> = process.env) {
  // Enable only on Render after verifying that every permitted ingress sets the visitor header.
  if (env.STAGING_MODE !== '1' || env.TRUST_RENDER_CLIENT_IP !== '1') return undefined;
  const key = env.ACCESS_RATE_LIMIT_KEY;
  if (!validToken(key)) throw new Error('Configure the access rate limit key.');
  const address = (headers.get('cf-connecting-ip') ?? '').trim();
  const type = address.includes('%') ? 0 : isIP(address);
  // Match alternate IPv6 spellings, and group missing/invalid ingress values into one bucket.
  const identity = type === 6 ? new URL(`http://[${address}]/`).hostname : type === 4 ? address : 'unavailable';
  return createHmac('sha256', Buffer.from(key, 'hex')).update(identity).digest('hex');
}
