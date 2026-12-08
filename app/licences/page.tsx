import type { Metadata } from 'next';
import Link from 'next/link';
import { licenceDraftNotice, licenceDraftParagraphs, licenceDraftTitle } from '../../lib/licences';

export const metadata: Metadata = { title: 'Photo licence drafts | Timurs' };

export default function LicenceDrafts() {
  return <section className="intro licence-page">
    <Link href="/">← Back to the collection</Link>
    <h1>Photo licence drafts</h1>
    <p>{licenceDraftNotice}</p>
    <nav aria-label="Licence drafts"><a href="#personal">Personal</a><a href="#commercial">Commercial</a></nav>
    {(['personal', 'commercial'] as const).map(kind => <section key={kind} aria-labelledby={kind}>
      <h2 id={kind} tabIndex={-1}>{licenceDraftTitle(kind)}</h2>
      {licenceDraftParagraphs(kind).map(paragraph => <p key={paragraph}>{paragraph}</p>)}
    </section>)}
  </section>;
}
