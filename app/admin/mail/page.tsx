import Link from 'next/link';
import { requireAdmin } from '../../../lib/admin-access';
import { db } from '../../../lib/db';
import { mailAttentionCount, mailNeedsAttention, outboxPreviewBody, retryableMail } from '../../../lib/mail-status';
import { isStagingRuntime } from '../../../lib/security';
import { pageOf, parsePage } from '../../../lib/pagination';
import Pagination from '../../../components/Pagination';
import { buyerLabelFilter, buyerLabels } from '../../../lib/buyer-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Private test email outbox | Timurs', referrer: 'strict-origin' as const };

const failureMessages: Record<string, string> = {
  retries_exhausted: 'Automatic retries ran out. Check the email provider or worker before retrying.',
  link_expired: 'The link has expired or would expire before the next retry. A new request can create a fresh link.',
  retry_window_closed: 'The provider’s retry window closed. Check its activity before arranging fresh access.',
  provider_configuration: 'The provider refused the sender, credentials or permissions. Check the email setup before retrying.',
  provider_rejected: 'The provider rejected this email. Check the address and provider activity before retrying.',
  test_recipient_changed: 'This recipient is no longer on the approved test email list.',
  receipt_unavailable: 'The paid order for the receipt is unavailable.',
  provider_rate_limit: 'The email provider is limiting requests.',
  provider_unavailable: 'The email provider is temporarily unavailable.',
  worker_error: 'The email worker could not prepare or save the message.',
};

const notices = new Map([
  ['queued', 'Email queued again. The worker will pick it up shortly.'],
  ['unavailable', 'This email cannot be retried. It may have expired, been queued already, or need its test transport enabled.'],
  ['dismissed', 'Warning dismissed. The email and failure reason are still in the outbox.'],
  ['no-warning', 'This email has no active warning to dismiss.'],
]);

export default async function Mail({ searchParams }: { searchParams: Promise<{ page?: string; notice?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const notice = params.notice && notices.get(params.notice);
  const page = parsePage(params.page), size = 25;
  const staging = isStagingRuntime();
  const [attention, result] = await Promise.all([
    mailAttentionCount(),
    db.query(`SELECT email_outbox.id,recipient,subject,${outboxPreviewBody(staging)} AS body,
      email_outbox.created_at,delivered_at,transport,attempts,next_attempt_at,
      failed_at,failure_code,lease_until>now() AS processing, (${mailNeedsAttention}) AS needs_attention,
      receipt_pdf IS NOT NULL AS has_receipt, (${retryableMail}) AS can_retry, buyer.buyer_label, receipt_order_id,
      buyer.archived_at IS NOT NULL AS order_archived
      FROM email_outbox LEFT JOIN orders buyer ON buyer.id=receipt_order_id
      ORDER BY needs_attention DESC, coalesce(warning_dismissed_at, email_outbox.created_at) DESC,email_outbox.id LIMIT $1 OFFSET $2`,
    [size + 1, (page - 1) * size]),
  ]);
  const messages = pageOf(result.rows, page, size);
  return <section className="admin">
    <Link href="/admin">← Administration</Link>
    <h1>Private email outbox</h1>
    <p>The email worker sends messages and retries temporary failures. {staging
      ? 'This outbox shows delivery status and previews for disposable customer addresses ending in .invalid.'
      : 'This outbox shows delivery status and previews of local test messages.'}</p>
    {attention > 0 && <aside className="mail-attention" aria-label="Email needs attention">
      <h2>{attention} {attention === 1 ? 'email needs' : 'emails need'} attention</h2>
      <p>Check the highlighted messages below. Automatic delivery has stopped for these messages.</p>
      {page !== 1 && <Link href="/admin/mail">See the first page of email problems</Link>}
    </aside>}
    {notice && <p role="status">{notice}</p>}
    <form className="mail-actions mail-refresh" action="/admin/mail" method="get">
      {page > 1 && <input type="hidden" name="page" value={page}/>}
      <button className="secondary-button" type="submit">Refresh delivery status</button>
    </form>
    {!messages.items.length && <p>No messages on this page.</p>}
    {messages.items.map(message => {
      const failed = !message.delivered_at && message.failed_at;
      const state = failed ? (message.needs_attention ? 'Needs attention' : 'Warning dismissed') : message.delivered_at
        ? message.transport === 'local' ? (staging ? 'Saved in test outbox' : 'Saved locally') : 'Accepted by email provider'
        : message.processing ? 'Sending' : message.attempts ? 'Waiting for retry' : 'Queued';
      const canRetry = failed && message.can_retry && (message.transport === 'local' || process.env.MAIL_TRANSPORT === 'resend');
      const buyer = buyerLabelFilter(message.buyer_label);
      return <article className={`catalogue-message${message.needs_attention ? ' mail-attention' : ''}`} key={message.id}>
        <h2>{message.subject}</h2>
        <p><strong>{state}</strong> · {message.attempts} {message.attempts === 1 ? 'attempt' : 'attempts'}</p>
        {(canRetry || message.needs_attention) && <div className="mail-actions">
          {canRetry && <form action="/admin/mail/retry" method="post">
            <input type="hidden" name="messageId" value={message.id}/>
            <button className="primary-button">Retry this email</button>
          </form>}
          {message.needs_attention && <form action="/admin/mail/dismiss" method="post">
            <input type="hidden" name="messageId" value={message.id}/>
            <button className="secondary-button">Dismiss warning</button>
          </form>}
        </div>}
        <p>To {message.recipient} · {message.created_at.toISOString()}</p>
        {message.receipt_order_id && <p>
          {!message.order_archived && <><Link href={`/admin/orders?q=${message.receipt_order_id}`}>View order</Link>{' · '}</>}
          Buyer type: {buyer ? buyerLabels[buyer] : 'Not recorded'}
        </p>}
        {state === 'Waiting for retry' && <p>Next attempt after <time dateTime={message.next_attempt_at.toISOString()}>{message.next_attempt_at.toUTCString()}</time></p>}
        {message.failure_code && <p>{failureMessages[message.failure_code] ?? 'Email delivery needs checking.'}</p>}
        {message.has_receipt && <p><a href={`/admin/mail/receipt/${message.id}`}>Download PDF receipt</a></p>}
        {message.body !== null && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.body}</pre>}
      </article>;
    })}
    <Pagination page={page} hasNext={messages.hasNext} path="/admin/mail"/>
  </section>;
}
