'use client';
import { useEffect, useState } from 'react';
import { isPhotoId } from '../lib/catalog-validation';

type Status = 'unknown' | 'pending' | 'paid' | 'expired' | 'retired' | 'unavailable';
const messages: Record<Status, string> = {
  unknown: 'Payment is confirmed after the shop receives verification from Stripe.',
  pending: 'We’re waiting for payment confirmation. Please wait here or check your inbox before trying another checkout.',
  paid: 'Payment confirmed. Your email with the PDF receipt and private download access has been queued.',
  expired: 'This checkout expired without a recorded payment. You can start again from the photo page.',
  retired: 'Payment confirmed. This test photo was permanently retired and the original is unavailable.',
  unavailable: 'We couldn’t confirm the status yet. Check your email or try again before starting another checkout.',
};

export default function CheckoutStatus() {
  const [status, setStatus] = useState<Status>('unknown');
  const [round, setRound] = useState(0);
  useEffect(() => {
    const attempt = new URLSearchParams(window.location.hash.slice(1)).get('attempt');
    if (!attempt || !isPhotoId(attempt)) return;
    const attemptId = attempt;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + 30_000;
    setStatus('pending');

    async function check() {
      try {
        const response = await fetch('/checkout/status', {
          method: 'POST', body: new URLSearchParams({ attempt: attemptId }),
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) throw new Error('Status unavailable');
        const { status: result } = await response.json();
        if (stop.signal.aborted) return;
        if (result === 'paid' || result === 'expired' || result === 'retired') {
          setStatus(result);
          return;
        }
      } catch {
        if (stop.signal.aborted) return;
      }
      if (Date.now() < deadline) timer = setTimeout(check, 3000);
      else setStatus('unavailable');
    }
    void check();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [round]);

  return <>
    <p role="status">{messages[status]}</p>
    {status === 'unavailable' && <button className="text-button" type="button" onClick={() => setRound(round + 1)}>Check payment status again</button>}
  </>;
}
