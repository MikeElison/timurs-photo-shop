'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { currencies, money, type Currency, type Prices } from '../lib/photos';
import { isPhotoId, isSalePrice } from '../lib/catalog-validation';

type Attempt = { id: string; selection: string };

function storedAttempt(storage: Storage, key: string): Attempt | undefined {
  const saved = JSON.parse(storage.getItem(key) ?? 'null');
  return saved && typeof saved.id === 'string' && isPhotoId(saved.id) ? saved : undefined;
}

export default function LicencePicker({ prices, sample = true, photoId, checkoutEnabled = false, verifiedEmail }: {
  prices: Prices; sample?: boolean; photoId?: string; checkoutEnabled?: boolean; verifiedEmail?: string;
}) {
  const [currency, setCurrency] = useState<Currency>('GBP');
  const [licence, setLicence] = useState<'personal' | 'commercial'>('personal');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const attempt = useRef<Attempt>(undefined);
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

  async function checkout() {
    if (!photoId || !available || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setMessage('');
    const storageKey = `timurs-checkout:${photoId}`;
    let navigating = false;
    try {
      const buyer = (verifiedEmail ?? email).trim().toLowerCase();
      const selection = JSON.stringify([currency, licence, amount, !!verifiedEmail, buyer]);
      // Store a digest and random ID, without placing the supplied email in storage.
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(selection));
      const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      const shareAcrossTabs = !!navigator.locks;
      async function withStorage<T>(operation: (storage: Storage) => T) {
        if (shareAcrossTabs) return navigator.locks.request(storageKey, () => operation(localStorage));
        return operation(sessionStorage);
      }
      if (attempt.current?.selection !== fingerprint) {
        const newAttempt = { id: crypto.randomUUID(), selection: fingerprint };
        try {
          attempt.current = await withStorage(storage => {
            const saved = storedAttempt(storage, storageKey);
            if (saved?.selection === fingerprint) return saved;
            storage.setItem(storageKey, JSON.stringify(newAttempt));
            return newAttempt;
          });
        } catch { attempt.current = newAttempt; }
      }
      const attemptId = attempt.current.id;
      const form = new URLSearchParams({
        photoId, currency, licence, attemptId, expectedAmount: String(amount),
        useVerifiedEmail: verifiedEmail ? '1' : '0',
      });
      if (!verifiedEmail) form.set('email', email);
      const response = await fetch('/api/checkout', { method: 'POST', body: form, signal: AbortSignal.timeout(45000) });
      const result = await response.json();
      if (result.startNewAttempt) {
        attempt.current = undefined;
        try {
          await withStorage(storage => {
            if (storedAttempt(storage, storageKey)?.id === attemptId) storage.removeItem(storageKey);
          });
        } catch { /* Storage may be unavailable. */ }
      }
      if (!response.ok || !result.url) throw new Error(result.error ?? 'Test checkout is unavailable.');
      window.location.assign(result.url);
      navigating = true;
    } catch (error) {
      setMessage(error instanceof Error && !(error instanceof DOMException) ? error.message : 'Checkout did not open in time. Try again to resume this attempt.');
    } finally {
      if (!navigating) { inFlight.current = false; setPending(false); }
    }
  }

  return <div className="purchase">
    <label className="currency">Display currency
      <select disabled={pending} value={currency} onChange={event => setCurrency(event.target.value as Currency)}>
        {currencies.map(code => <option key={code}>{code}</option>)}
      </select>
    </label>
    <fieldset>
      <legend>Choose a {sample ? 'sample ' : ''}licence</legend>
      {(['personal', 'commercial'] as const).map(kind => <label className={`licence ${licence === kind ? 'selected' : ''}`} key={kind}>
        <input type="radio" disabled={pending} name="licence" value={kind} checked={licence === kind} onChange={() => setLicence(kind)}/>
        <span><strong>{kind === 'personal' ? 'Personal' : 'Commercial'}</strong><small>{kind === 'personal' ? 'Illustrative: private enjoyment.' : 'Illustrative: business use.'}</small></span>
        <b>{money(prices[currency][kind], currency)}</b>
      </label>)}
    </fieldset>
    <p className="total" aria-live="polite">{sample ? 'Sample price' : 'Listed price'} <strong>{money(amount, currency)}</strong></p>
    {!sample && checkoutEnabled && available ? <form onSubmit={event => { event.preventDefault(); void checkout(); }}>
      <p>{verifiedEmail ? <>Purchasing as <strong>{verifiedEmail}</strong>. To use another email, end this customer session first.</> : <>Guest checkout is welcome; no account is required. Use your account email if you want this purchase in your verified purchase history.</>}</p>
      {!verifiedEmail && <label>Email for your test purchase<input type="email" disabled={pending} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254}/></label>}
      <button className="primary-button" disabled={pending}>{pending ? 'Opening Stripe test checkout…' : 'Buy in Stripe test mode'}</button>
      <p className="image-note">Use Stripe test payment details only. Check the private email outbox or your configured test inbox. Licence terms are demonstrations.</p>
    </form> : <p className="image-note">{sample ? 'Sample artwork cannot be purchased.' : !checkoutEnabled ? 'Test checkout requires local Stripe test keys and webhook setup.' : 'This price is unavailable. Choose another currency or licence, or contact the seller.'}</p>}
    <p><Link href="/purchases/recover">Resend purchase access</Link> · <Link href="/account/sign-in">Optional customer account</Link></p>
    <p role="status">{message}</p>
  </div>;
}
