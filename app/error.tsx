'use client';
import Link from 'next/link';
export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return <section className="intro"><h1>This page is temporarily unavailable</h1>
    <p>Please try again. A page error does not remove your saved purchases.</p>
    <button className="primary-button" onClick={() => retry()}>Try again</button>
    <p><Link href="/">Return to the collection</Link></p>
  </section>;
}
