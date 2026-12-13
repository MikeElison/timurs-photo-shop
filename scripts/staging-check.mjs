import { stagingAccess, stagingDatabase } from './staging-config.mjs';
import { validateStagingMailSettings } from './mail-test-recipients.mjs';

const env = process.env;
if (!stagingAccess()) throw new Error('Configure STAGING_MODE=1, an HTTPS APP_URL and STAGING_ACCESS_PASSWORD (64 lowercase hex characters).');
stagingDatabase();
if (env.PHOTO_STORAGE !== 's3' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(env.S3_BUCKET ?? '') ||
    !env.S3_REGION || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
  throw new Error('Staging requires a private S3 bucket, its region and credentials.');
}
if (env.S3_ENDPOINT) {
  const endpoint = URL.parse(env.S3_ENDPOINT);
  if (endpoint?.protocol !== 'https:' || endpoint.pathname !== '/' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Use an HTTPS S3 API origin or leave S3_ENDPOINT unset for AWS.');
  }
}
if (!/^sk_test_[A-Za-z0-9]+$/.test(env.STRIPE_SECRET_KEY ?? '') || !env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) {
  throw new Error('Staging requires a Stripe sandbox secret key and endpoint signing secret.');
}
validateStagingMailSettings(env);
if (env.TRUST_RENDER_CLIENT_IP === '1' && !/^[a-f0-9]{64}$/.test(env.ACCESS_RATE_LIMIT_KEY ?? '')) {
  throw new Error('Configure ACCESS_RATE_LIMIT_KEY before enabling trusted Render client-IP limits.');
}
if (env.ADMIN_MFA_REQUIRED === '1' && !/^[a-f0-9]{64}$/.test(env.ADMIN_MFA_ENCRYPTION_KEY ?? '')) {
  throw new Error('Configure ADMIN_MFA_ENCRYPTION_KEY before requiring admin authenticators.');
}
console.log('Staging settings passed format checks.');
