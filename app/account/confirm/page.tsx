'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
export default function ConfirmEmail() {
  const [access, setAccess] = useState<{ token: string; purpose: string }>();
  const initialAccess = useRef<{ token: string; purpose: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (!initialAccess.current) {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const token = params.get('token'), purpose = params.get('purpose');
      if (!token || !/^[a-f0-9]{64}$/.test(token) || !purpose || !['register', 'login', 'recover'].includes(purpose)) {
        router.replace('/account/link-unavailable'); return;
      }
      initialAccess.current = { token, purpose };
      window.history.replaceState(null, '', window.location.pathname);
    }
    // Keep the parsed fragment across development Strict Mode's effect replay.
    const current = initialAccess.current;
    const controller = new AbortController();
    void fetch('/account/check-link', { method: 'POST', body: new URLSearchParams(current), signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Link check unavailable.');
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (result.valid === true) setAccess(current);
        else router.replace(`/account/link-unavailable?purpose=${current.purpose}`);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [router]);
  const label = access?.purpose === 'register' ? 'Create my account' : access?.purpose === 'recover' ? 'Confirm guest purchase access' : 'Confirm account sign-in';
  return <section className="intro"><h1>{access ? 'Confirm email access' : failed ? 'Unable to check this link' : 'Checking your email link…'}</h1>{access ? <>
    <p>{access.purpose === 'register' ? 'Choose “Create my account” to finish verifying your email and create your optional private account.' : access.purpose === 'recover' ? 'This opens your purchases for 30 minutes without creating an account.' : 'This signs you in to your existing private account.'}</p>
    <form action="/account/verify" method="post"><input type="hidden" name="token" value={access.token}/><input type="hidden" name="purpose" value={access.purpose}/><button className="primary-button">{label}</button></form>
  </> : failed ? <p>Please reopen the complete link from your email to try again, or <Link href="/account/sign-in">request a fresh link</Link>.</p> : <p role="status">Please wait while we check that your link is still available.</p>}
  <p>Only confirm an email request you made yourself.</p></section>;
}
