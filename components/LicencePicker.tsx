'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { currencies, money, type Currency, type Prices } from '../lib/photos';
import { isSalePrice } from '../lib/catalog-validation';
import { LICENCE_DRAFT_VERSION, licenceNames, licenceSnapshot, type LicenceKind } from '../lib/licences';

import { readCheckoutAttempts, selectCheckoutAttempt, type CheckoutAttempts } from '../lib/checkout-attempts';

const checkoutUnavailable = 'Checkout could not be opened. Try again to resume this attempt.';

export default function LicencePicker({ prices, sample = true, photoId, checkoutEnabled = false, verifiedEmail }: {
  prices: Prices; sample?: boolean; photoId?: string; checkoutEnabled?: boolean; verifiedEmail?: string;
}) {
  const [currency, setCurrency] = useState<Currency>('GBP');
  const [licence, setLicence] = useState<LicenceKind>('personal');
  const [accepted, setAccepted] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const attempts = useRef<CheckoutAttempts>({});
  const [restart, setRestart] = useState<{ selection: string; id: string }>();
  const inFlight = useRef(false);
  const amount = prices[currency][licence];
  const available = isSalePrice(amount, currency);
  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      inFlight.current = false;
      setPending(false);
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function checkout(startAgain = false) {
    if (!photoId || !available || !accepted || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setMessage('');
    setRestart(undefined);
    const storageKey = `timurs-checkout:${photoId}`;
    let navigating = false;
    try {
      const buyer = (verifiedEmail ?? email).trim().toLowerCase();
      const selection = JSON.stringify([currency, licence, LICENCE_DRAFT_VERSION, amount, !!verifiedEmail, buyer]);
      // Store a digest and random ID, without placing the supplied email in storage.
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(selection));
      const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      const shareAcrossTabs = !!navigator.locks;
      async function withStorage<T>(operation: (storage: Storage) => T) {
        if (shareAcrossTabs) return navigator.locks.request(storageKey, () => operation(localStorage));
        return operation(sessionStorage);
      }
      const now = Date.now();
      const replaceId = startAgain && restart?.selection === fingerprint ? restart.id : undefined;
      const choose = (saved: CheckoutAttempts) => selectCheckoutAttempt(saved, fingerprint, now, () => crypto.randomUUID(), replaceId);
      const memory = readCheckoutAttempts(JSON.stringify(attempts.current), now);
      let attemptId: string;
      try {
        attemptId = await withStorage(storage => {
          const saved = { ...memory, ...readCheckoutAttempts(storage.getItem(storageKey), now) };
          const choice = choose(saved);
          attempts.current = choice.attempts;
          try { storage.setItem(storageKey, JSON.stringify(choice.attempts)); }
          catch { /* Keep the same attempt in memory if persistence is unavailable. */ }
          return choice.id;
        });
      } catch {
        const choice = choose(memory);
        attempts.current = choice.attempts;
        attemptId = choice.id;
      }
      const form = new URLSearchParams({
        photoId, currency, licence, attemptId, expectedAmount: String(amount), licenceVersion: LICENCE_DRAFT_VERSION,
        useVerifiedEmail: verifiedEmail ? '1' : '0',
      });
      if (verifiedEmail) form.set('expectedVerifiedEmail', verifiedEmail);
      else form.set('email', email);
      const response = await fetch('/api/checkout', { method: 'POST', body: form, signal: AbortSignal.timeout(45000) });
      const result = await response.json().catch(() => null);
      if (result?.startNewAttempt) setRestart({ selection: fingerprint, id: attemptId });
      if (!response.ok || !result?.url) {
        setMessage(typeof result?.error === 'string' ? result.error : checkoutUnavailable);
        return;
      }
      window.location.assign(result.url);
      navigating = true;
    } catch {
      setMessage(checkoutUnavailable);
    } finally {
      if (!navigating) { inFlight.current = false; setPending(false); }
    }
  }

  return <section className="purchase" aria-label="Licence and price">
    <label className="currency">Currency
      <select disabled={pending} value={currency} onChange={event => { setCurrency(event.target.value as Currency); setRestart(undefined); setMessage(''); }}>
        {currencies.map(code => <option key={code}>{code}</option>)}
      </select>
    </label>
    <fieldset>
      <legend>Choose a {sample ? 'sample ' : ''}licence</legend>
      {(['personal', 'commercial'] as const).map(kind => <label className={`licence ${licence === kind ? 'selected' : ''}`} key={kind}>
        <input type="radio" disabled={pending} name="licence" value={kind} checked={licence === kind} onChange={() => { setLicence(kind); setAccepted(false); setRestart(undefined); setMessage(''); }}/>
        <span><strong>{licenceNames[kind]}</strong><small>{kind === 'personal' ? 'Private use' : 'Business use'}</small></span>
        <b>{money(prices[currency][kind], currency)}</b>
      </label>)}
    </fieldset>
    {!sample && <details className="licence-preview">
      <summary>Read the {licenceNames[licence]} licence draft</summary>
      <p className="licence-terms">{licenceSnapshot(licence)}</p>
    </details>}
    <p className="total" aria-live="polite">{sample ? 'Sample price' : 'Licence price'} <strong>{money(amount, currency)}</strong></p>
    {!sample && checkoutEnabled && available ? <form onSubmit={event => { event.preventDefault(); void checkout(!!restart); }}>
      {verifiedEmail ? <p>Receipt and download for <strong>{verifiedEmail}</strong>.</p> :
        <label className="purchase-email">Email for receipt and download
          <input type="email" disabled={pending} autoComplete="email" value={email} onChange={event => { setEmail(event.target.value); setRestart(undefined); setMessage(''); }} required maxLength={254}/>
          <span>Guest checkout is available.</span>
        </label>}
      <label className="licence-acceptance">
        <input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} required disabled={pending} />
        <span>I accept the {licenceNames[licence]} licence draft for this test order.</span>
      </label>
      <button className="primary-button" disabled={pending}>{pending ? 'Opening Stripe test checkout…' : restart ? 'Start a new checkout' : 'Buy licence'}</button>
      <p className="checkout-note">Stripe test mode · No real payment · Demo licence terms</p>
    </form> : <p className="checkout-note">{sample ? 'Sample artwork cannot be purchased.' : !checkoutEnabled ? 'Test checkout is unavailable.' : 'This price is unavailable. Choose another currency or licence, or contact the seller.'}</p>}
    {!sample && <div className="purchase-links">
      <Link href="/purchases/recover">Resend purchase access</Link>
      <Link href={verifiedEmail ? '/account' : '/account/sign-in'}>{verifiedEmail ? 'My purchases' : 'Sign in or create an account'}</Link>
    </div>}
    <p className="purchase-status" role="status">{message}</p>
  </section>;
}
