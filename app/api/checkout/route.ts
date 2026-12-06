import { handleCheckout } from '../../../lib/checkout-http';

export async function POST(request: Request) {
  return handleCheckout(request);
}
