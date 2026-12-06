import { handleStripeWebhook } from '../../../../lib/stripe-webhook-http';

export async function POST(request: Request) {
  return handleStripeWebhook(request);
}
