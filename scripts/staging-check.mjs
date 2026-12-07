import { stagingAccess, stagingDatabase } from './staging-config.mjs';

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
if (env.MAIL_TRANSPORT !== 'resend' || !env.RESEND_API_KEY?.startsWith('re_') ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.MAIL_TEST_RECIPIENT?.trim() ?? '')) {
  throw new Error('Configure Resend and one development inbox for staging mail.');
}
console.log('Staging settings passed format checks.');
