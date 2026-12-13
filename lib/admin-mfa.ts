import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { validToken } from './security';

function authenticatorKey() {
  const key = process.env.ADMIN_MFA_ENCRYPTION_KEY;
  if (!validToken(key)) throw new Error('Configure ADMIN_MFA_ENCRYPTION_KEY.');
  return Buffer.from(key, 'hex');
}

export function encryptAuthenticator(secret: string, owner: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', authenticatorKey(), iv);
  cipher.setAAD(Buffer.from(owner));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}

export function decryptAuthenticator(saved: string, owner: string) {
  const [iv, tag, encrypted] = saved.split('.').map(part => Buffer.from(part, 'base64url'));
  if (iv?.length !== 12 || tag?.length !== 16 || !encrypted?.length) throw new Error('Invalid authenticator record.');
  const decipher = createDecipheriv('aes-256-gcm', authenticatorKey(), iv);
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export const newAuthenticatorSecret = () => new Secret({ size: 20 }).base32;

export function authenticatorStep(code: unknown, secret: string, timestamp: number) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return undefined;
  const totp = new TOTP({ secret, algorithm: 'SHA1', digits: 6, period: 30 });
  const delta = totp.validate({ token: code, timestamp, window: 1 });
  return delta === null ? undefined : Math.floor(timestamp / 30_000) + delta;
}
