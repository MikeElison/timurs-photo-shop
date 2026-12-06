import { randomUUID } from 'node:crypto';
import { assertOriginal } from './photo-storage';
import { smallForm } from './http-form';
import { db } from './db';
import { findUploaded } from './catalog';
import { isPhotoId } from './catalog-validation';
import { stripeClient } from './stripe';
import { appOrigin, isLocalRuntime, localHeaders, normalizeEmail, TEST_LICENCES } from './security';
import { customerIdentity, CUSTOMER_COOKIE } from './customers';

// Tests supply a real Stripe SDK with an isolated transport. HTTP callers
// cannot supply a client or override the server's catalogue prices.
export async function handleCheckout(request: Request, client = stripeClient) {
  if (!isLocalRuntime() || !localHeaders(request.headers, true)) return Response.json({ error: 'Local same-origin request required.' }, { status: 403 });
  if (Number(request.headers.get('content-length') ?? 0) > 8192) return new Response(null, { status: 413 });
  let form: FormData;
  let email: string;
  try {
    form = await smallForm(request);
  } catch {
    return Response.json({ error: 'Enter a valid purchase email and checkout form.' }, { status: 400 });
  }
  // A verified customer session is authoritative even if a caller supplies a
  // different email. Guest form addresses never establish an account session.
  const token = request.headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(`${CUSTOMER_COOKIE}=`))?.slice(CUSTOMER_COOKIE.length + 1);
  let customer;
  try { customer = await customerIdentity(token); }
  catch { return Response.json({ error: 'Could not check your sign-in. Please try again.' }, { status: 503 }); }
  if (form.get('useVerifiedEmail') === '1' && !customer) return Response.json({ error: 'Your sign-in has expired. Sign in again or reload this page to check out as a guest.' }, { status: 401 });
  try { email = customer?.email ?? normalizeEmail(form.get('email')); }
  catch { return Response.json({ error: 'Enter a valid purchase email.' }, { status: 400 }); }
  const id = form.get('photoId'), currency = form.get('currency'), licence = form.get('licence');
  if (typeof id !== 'string' || !isPhotoId(id) || !['GBP', 'EUR', 'USD'].includes(String(currency)) || !['personal', 'commercial'].includes(String(licence))) return Response.json({ error: 'Choose a valid photo, currency, and licence.' }, { status: 400 });
  let orderId: string | undefined;
  try {
    const stripe = client();
    const photo = await findUploaded(id);
    if (!photo) return Response.json({ error: 'This photo is not available.' }, { status: 404 });
    await assertOriginal(id, photo.storage);
    const selectedCurrency = currency as 'GBP' | 'EUR' | 'USD', selectedLicence = licence as 'personal' | 'commercial';
    const amount = photo.prices[selectedCurrency]?.[selectedLicence];
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('The selected price is unavailable.');
    orderId = randomUUID();
    await db.query('INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [orderId, id, email, photo.title, selectedLicence, TEST_LICENCES[selectedLicence], selectedCurrency, amount]);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', allowed_payment_method_types: ['card'], customer_email: email,
      line_items: [{ quantity: 1, price_data: { currency: selectedCurrency.toLowerCase(), unit_amount: amount, product_data: { name: `${photo.title} — ${selectedLicence} licence (TEST)` } } }],
      metadata: { order_id: orderId }, client_reference_id: orderId,
      success_url: `${appOrigin()}/checkout/return`, cancel_url: `${appOrigin()}/photos/${photo.slug}`,
    }, { idempotencyKey: `checkout:${orderId}` });
    if (session.livemode || !session.url) throw new Error('Invalid test Checkout response.');
    const url = new URL(session.url);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('Invalid test Checkout URL.');
    await db.query('UPDATE orders SET stripe_session_id=$2 WHERE id=$1', [orderId, session.id]);
    return Response.json({ url: session.url });
  } catch {
    // A later verified payment can still recover an uncertain creation response.
    if (orderId) await db.query("UPDATE orders SET status='checkout_failed' WHERE id=$1 AND status='pending'", [orderId]).catch(() => {});
    return Response.json({ error: 'Test checkout is unavailable. Ask the administrator to check the Stripe test keys, webhook setup, and photo availability.' }, { status: 503 });
  }
}
