import { randomUUID } from 'node:crypto';
import { assertOriginal } from './photo-storage';
import { smallForm } from './http-form';
import { db } from './db';
import { findUploaded } from './catalog';
import { isPhotoId, isSalePrice } from './catalog-validation';
import { stripeClient } from './stripe';
import { appOrigin, isShopRuntime, shopHeaders, normalizeEmail } from './security';
import { LICENCE_DRAFT_VERSION, licenceSnapshot, type LicenceKind } from './licences';
import { customerIdentity, CUSTOMER_COOKIE } from './customers';
import { currencies, money, type Currency } from './photos';

const orderFields = 'id, photo_id, email, licence, licence_terms, currency, amount, photo_title, status, stripe_session_id, created_at, checkout_verified_email, checkout_options_version';
type CheckoutOrder = {
  id: string; photo_id: string; email: string; licence: LicenceKind; licence_terms: string; currency: Currency;
  amount: number; photo_title: string; status: string; stripe_session_id: string | null;
  created_at: Date; checkout_verified_email: boolean; checkout_options_version: number;
};
type CheckoutSelection = {
  photoId: string; email: string; currency: Currency; licence: LicenceKind;
  amount: number; verified: boolean; terms: string;
};
async function findAttempt(attemptId: string) {
  const result = await db.query<CheckoutOrder>(`SELECT ${orderFields} FROM orders WHERE checkout_attempt_id=$1`, [attemptId]);
  return result.rows[0] as CheckoutOrder | undefined;
}
function errorResponse(error: string, status: number, startNewAttempt = false) {
  return Response.json({ error, startNewAttempt }, { status });
}
function priceChanged(amount: number, currency: Currency) {
  return errorResponse(`The current price is ${money(amount, currency)}. Reload the photo page to review the price before continuing.`, 409);
}

function attemptError(order: CheckoutOrder, selection: CheckoutSelection) {
  if (order.photo_id !== selection.photoId || order.email !== selection.email || order.currency !== selection.currency ||
      order.licence !== selection.licence || order.amount !== selection.amount || order.checkout_verified_email !== selection.verified) {
    return errorResponse('These checkout details changed. Review your selection, then choose Start a new checkout.', 409, true);
  }
  if (order.status === 'paid') {
    return errorResponse('This checkout is already paid. Check your purchase email or My purchases. Choose Start a new checkout only if you want another purchase.', 409, true);
  }
  if (order.status === 'expired') {
    return errorResponse('This checkout expired. Choose Start a new checkout to try again.', 409, true);
  }
  if (order.licence_terms !== selection.terms) {
    return errorResponse('This checkout used earlier licence terms. Review the current draft before starting a new checkout.', 409, true);
  }
  // Stop before Stripe can prune the key, including after a lost creation response.
  if (!order.stripe_session_id && Date.now() - order.created_at.getTime() >= 23 * 3600000) {
    return errorResponse('This checkout can no longer be resumed. Check your purchase email before starting a new checkout.', 409, true);
  }
}

export async function handleCheckout(request: Request, client = stripeClient) {
  if (!isShopRuntime() || !shopHeaders(request.headers, true)) return errorResponse('A same-origin shop request is required.', 403);
  if (Number(request.headers.get('content-length') ?? 0) > 8192) return new Response(null, { status: 413 });
  let form: FormData;
  try { form = await smallForm(request); }
  catch { return errorResponse('Enter a valid checkout form.', 400); }

  const photoId = form.get('photoId'), attemptId = form.get('attemptId');
  const currency = form.get('currency') as Currency, licence = form.get('licence') as LicenceKind;
  const shown = form.get('expectedAmount');
  if (typeof photoId !== 'string' || !isPhotoId(photoId) || typeof attemptId !== 'string' || !isPhotoId(attemptId) ||
      !currencies.includes(currency) || (licence !== 'personal' && licence !== 'commercial') ||
      typeof shown !== 'string' || !/^[0-9]{1,8}$/.test(shown)) {
    return errorResponse('Choose a valid photo, currency, and licence. Reload the photo page if it was already open.', 400);
  }
  const acceptedVersion = form.get('licenceVersion');
  if (!acceptedVersion) return errorResponse('Accept the selected licence draft before continuing.', 400);
  if (acceptedVersion !== LICENCE_DRAFT_VERSION) return errorResponse('The licence draft has changed. Reload the photo page to review the current terms.', 409);
  const terms = licenceSnapshot(licence);
  const expectedAmount = Number(shown);

  // The verified session controls the email regardless of the form contents.
  const token = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${CUSTOMER_COOKIE}=`))?.slice(CUSTOMER_COOKIE.length + 1);
  let customer;
  try { customer = await customerIdentity(token); }
  catch { return errorResponse('Could not check your sign-in. Please try again.', 503); }
  const expectsVerifiedEmail = form.get('useVerifiedEmail') === '1';
  if (expectsVerifiedEmail && !customer) {
    return errorResponse('Your sign-in has expired. Sign in again or reload this page to check out as a guest.', 401);
  }
  if (customer && (!expectsVerifiedEmail || form.get('expectedVerifiedEmail') !== customer.email)) {
    return errorResponse('Your sign-in changed. Reload the photo page and check the receipt email before continuing.', 409);
  }
  let email: string;
  try { email = customer?.email ?? normalizeEmail(form.get('email')); }
  catch { return errorResponse('Enter a valid purchase email.', 400); }
  const verified = !!customer;
  const selection = { photoId, email, currency, licence, amount: expectedAmount, verified, terms };

  let creatingOrderId: string | undefined;
  try {
    // Resolve known terminal attempts even if the listing or its originals are unavailable.
    let order = await findAttempt(attemptId);
    if (order) {
      const error = attemptError(order, selection);
      if (error) return error;
    }
    const stripe = client();
    const photo = await findUploaded(photoId);
    if (!photo) return errorResponse('This photo is not available.', 404);
    const amount = photo.prices[currency]?.[licence];
    if (!isSalePrice(amount, currency)) return errorResponse('This price is unavailable. Ask the seller to check the listing.', 409);
    if (expectedAmount !== amount) return priceChanged(amount, currency);
    await assertOriginal(photoId, photo.storage);

    if (!order) {
      // A unique attempt ID lets concurrent requests converge on one order.
      // The revision check covers a price/publication change during this request.
      const result = await db.query<CheckoutOrder>(`INSERT INTO orders
        (id,photo_id,email,photo_title,photo_collection,licence,licence_terms,currency,amount,checkout_attempt_id,checkout_verified_email,checkout_options_version)
        SELECT $1,id,$2,title,collection,$3,$4,$5,$6,$7,$8,2 FROM photos WHERE id=$9 AND published AND revision=$10 FOR SHARE
        ON CONFLICT (checkout_attempt_id) DO NOTHING RETURNING ${orderFields}`,
        [randomUUID(), email, licence, terms, currency, amount, attemptId, verified, photoId, photo.revision]);
      order = result.rows[0] ?? await findAttempt(attemptId);
      if (!order) return errorResponse('The listing changed. Reload the photo page and review it before continuing.', 409);
      const error = attemptError(order, selection);
      if (error) return error;
    }

    let session;
    if (order.stripe_session_id) {
      session = await stripe.checkout.sessions.retrieve(order.stripe_session_id);
      if (session.livemode || session.id !== order.stripe_session_id) throw new Error('Invalid test Checkout session.');
      if (session.status === 'complete' || session.payment_status === 'paid') {
        return errorResponse('Stripe has received this checkout. Check your purchase email or My purchases before starting another purchase.', 409);
      }
      if (session.status !== 'open') return errorResponse('This checkout expired. Choose Start a new checkout to try again.', 409, true);
    } else {
      creatingOrderId = order.id;
      // Stripe requires identical parameters on retries of old idempotency keys.
      const currentOptions = order.checkout_options_version >= 2;
      session = await stripe.checkout.sessions.create({
        ...(currentOptions ? { adaptive_pricing: { enabled: false } } : {}),
        mode: 'payment', allowed_payment_method_types: ['card'], customer_email: order.email,
        line_items: [{ quantity: 1, price_data: {
          currency: order.currency.toLowerCase(), unit_amount: order.amount,
          product_data: { name: `${order.photo_title} — ${order.licence} licence (TEST)` },
        } }],
        metadata: { order_id: order.id }, client_reference_id: order.id,
        success_url: appOrigin() + '/checkout/return' + (currentOptions ? '#attempt=' + attemptId : ''), cancel_url: `${appOrigin()}/photos/${photo.slug}`,
      }, { idempotencyKey: `checkout:${order.id}` });
    }
    if (session.livemode || !session.url) throw new Error('Invalid test Checkout response.');
    const url = new URL(session.url);
    if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw new Error('Invalid test Checkout URL.');
    if (creatingOrderId) {
      const bound = await db.query(`UPDATE orders SET stripe_session_id=$2,
        status=CASE WHEN status='checkout_failed' THEN 'pending' ELSE status END,
        payment_candidate_session_id=NULL,
        payment_check_after=CASE WHEN stripe_session_id IS NULL THEN now()+interval '2 minutes' ELSE payment_check_after END,
        payment_check_token=CASE WHEN stripe_session_id IS NULL THEN NULL ELSE payment_check_token END,
        payment_checked_at=CASE WHEN stripe_session_id IS NULL THEN NULL ELSE payment_checked_at END,
        payment_issue=CASE WHEN stripe_session_id IS NULL THEN NULL ELSE payment_issue END
        WHERE id=$1 AND (stripe_session_id IS NULL OR stripe_session_id=$2) RETURNING status`, [creatingOrderId, session.id]);
      if (!bound.rowCount) throw new Error('Conflicting Checkout session.');
      if (bound.rows[0].status === 'paid') {
        return errorResponse('This checkout is already paid. Check your purchase email or My purchases.', 409, true);
      }
      if (bound.rows[0].status === 'expired') {
        return errorResponse('This checkout expired. Choose Start a new checkout to try again.', 409, true);
      }
    }
    return Response.json({ url: session.url });
  } catch {
    // A later verified payment can still recover an uncertain creation response.
    if (creatingOrderId) {
      await db.query("UPDATE orders SET status='checkout_failed' WHERE id=$1 AND status='pending' AND stripe_session_id IS NULL", [creatingOrderId]).catch(() => {});
    }
    return errorResponse('Test checkout is unavailable. Try again to resume this attempt, or ask the administrator to check Stripe and the photo.', 503);
  }
}
