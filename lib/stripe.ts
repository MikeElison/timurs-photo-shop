import Stripe from 'stripe';
export function stripeSandboxKeyConfigured() { return /^sk_test_[A-Za-z0-9]+$/.test(process.env.STRIPE_SECRET_KEY ?? ''); }
export function stripeConfigured() { return stripeSandboxKeyConfigured() && (process.env.STRIPE_WEBHOOK_SECRET ?? '').startsWith('whsec_'); }
export function stripePaymentClient() {
  if (!stripeSandboxKeyConfigured()) throw new Error('Configure a Stripe sandbox API key first.');
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { maxNetworkRetries: 2, timeout: 15000 });
}
export function stripeClient() {
  if (!stripeConfigured()) throw new Error('Configure Stripe test keys and the webhook signing secret first.');
  return stripePaymentClient();
}
