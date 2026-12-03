import Link from 'next/link';
export default function PurchaseLinkUnavailable() {
  return <section className="intro"><h1>This purchase link can’t be used</h1>
    <p>The link may have expired or been copied incompletely. An expired link does not by itself remove your purchased download rights.</p>
    <p><Link href="/purchases/recover">Email me a fresh purchase-access link</Link></p>
    <p><Link href="/account">View my purchases</Link> · <Link href="/">Return to the collection</Link></p>
  </section>;
}
