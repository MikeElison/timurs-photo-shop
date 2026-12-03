import Link from 'next/link';
import { requireLocalAdmin } from '../../../lib/admin-access';
import { db } from '../../../lib/db';
import { deliverOutbox } from '../../../lib/outbox';
import { pageOf, parsePage } from '../../../lib/pagination';
import Pagination from '../../../components/Pagination';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Private test email outbox | Timurs', referrer: 'strict-origin' as const };
export default async function Mail({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireLocalAdmin();
  await deliverOutbox();
  const page = parsePage((await searchParams).page), size = 25;
  const result = await db.query('SELECT id,recipient,subject,body,created_at,delivered_at FROM email_outbox ORDER BY created_at DESC,id LIMIT $1 OFFSET $2', [size + 1, (page - 1) * size]);
  const messages = pageOf(result.rows, page, size);
  return <section className="admin"><Link href="/admin">← Administration</Link><h1>Private email outbox</h1>
    <p>Local test emails only. These messages have not been sent over the internet. Links in them are private credentials.</p>
    {!messages.items.length && <p>No messages on this page.</p>}
    {messages.items.map(message => <article className="catalogue-message" key={message.id}><h2>{message.subject}</h2>
      <p>To: {message.recipient} · {message.created_at.toISOString()}</p>
      <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.body}</pre>
    </article>)}
    <Pagination page={page} hasNext={messages.hasNext} path="/admin/mail"/>
  </section>;
}
