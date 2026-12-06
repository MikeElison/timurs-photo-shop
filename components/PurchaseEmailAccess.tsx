'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useFragmentToken } from './useFragmentToken';
import PurchaseReceipt, { type PurchaseReceiptData } from './PurchaseReceipt';

export default function PurchaseEmailAccess() {
  const token = useFragmentToken();
  if (token) return <ReceiptLookup key={token} token={token}/>;
  if (token === null) return <Unavailable message="Open the full link from your purchase email."/>;
  return <CheckingLink/>;
}

function CheckingLink() {
  return <section className="intro"><h1>Open your purchase</h1><p role="status">Checking your purchase link…</p><noscript>Enable JavaScript to open this email link.</noscript></section>;
}

function Unavailable({ message }: { message: string }) {
  return <section className="intro">
    <h1>Purchase link unavailable</h1>
    <p>{message}</p>
    <Link href="/purchases/recover">Request a fresh purchase-access email</Link>
  </section>;
}

function ReceiptLookup({ token }: { token: string }) {
  const [order, setOrder] = useState<PurchaseReceiptData>();
  const [failure, setFailure] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/purchases/access/details', {
      method: 'POST', body: new URLSearchParams({ token }), signal: controller.signal,
    }).then(async response => {
      if (response.status === 404) {
        if (!controller.signal.aborted) setFailure('This purchase link is invalid or has expired.');
        return;
      }
      if (!response.ok) throw new Error('Purchase access unavailable');
      const receipt = await response.json();
      if (!controller.signal.aborted) setOrder(receipt);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure('Could not check this link. Reopen the link from your email to try again.');
    });
    return () => controller.abort();
  }, [token]);
  if (order) return <PurchaseReceipt order={order} token={token}/>;
  if (failure) return <Unavailable message={failure}/>;
  return <CheckingLink/>;
}
