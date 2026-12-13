import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireAdmin } from '../../../lib/admin-access';
import { adminSearch } from '../../../lib/admin-search';
import { listOutboxPage, mailAttentionCount, outboxHref, outboxPath } from '../../../lib/mail-status';
import { isStagingRuntime } from '../../../lib/security';
import { MAIL_PAGE_SIZE, pageCount, parsePage } from '../../../lib/pagination';
import Pagination from '../../../components/Pagination';
import { buyerLabelFilter, buyerLabels } from '../../../lib/buyer-labels';
import { readWorkerHealth } from '../../../lib/worker-health';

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

const ukTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
const workerStates = {
  ok: 'Active',
  paused: 'Paused',
  failed: 'Check failed',
  stale: 'No recent check',
  waiting: 'Waiting for first check',
  unavailable: 'Status unavailable',
};

function OutboxViewFields({ q, page }: { q: string; page: number }) {
  return <>
    {q && <input type="hidden" name="q" value={q} />}
    {page > 1 && <input type="hidden" name="page" value={page} />}
  </>;
}

export default async function Mail({ searchParams }: { searchParams: Promise<{ page?: string; notice?: string; q?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const notice = params.notice && notices.get(params.notice);
  const q = adminSearch(params.q);
  const page = parsePage(params.page);
  const staging = isStagingRuntime();
  const [attention, { items: messages, total: totalEmails }, worker] = await Promise.all([
    mailAttentionCount(),
    listOutboxPage(q, page, staging),
    readWorkerHealth(),
  ]);
  const workerAttention = worker.some(task => task.needsAttention);
  const totalPages = pageCount(totalEmails, MAIL_PAGE_SIZE);
  if (page > totalPages) redirect(outboxHref(q, totalPages, params.notice ?? ''));
  const emailCount = `${totalEmails.toLocaleString('en-GB')}${q ? ' matching' : ''} ${totalEmails === 1 ? 'email' : 'emails'}`;
  return <section className="admin">
    <Link href="/admin">← Administration</Link>
    <h1>Private email outbox</h1>
    <p>The email worker sends messages and retries temporary failures. {staging
      ? 'This outbox shows delivery status and previews for disposable customer addresses ending in .invalid.'
      : 'This outbox shows delivery status and previews of local test messages.'}</p>
    <section className={workerAttention ? 'mail-attention' : 'catalogue-message'} aria-labelledby="worker-status-heading">
      <h2 id="worker-status-heading">Worker status</h2>
      <dl className="order-facts">
        {worker.map(({ task, state, checkedAt, lastSuccessAt, oldestOverdueAt }) => <div key={task}>
          <dt>{task === 'email' ? 'Email delivery' : 'Payment recovery'}</dt>
          <dd><strong>{workerStates[state]}</strong></dd>
          {state === 'paused' && <dd>Requires a Stripe sandbox key on the worker.</dd>}
          {checkedAt && <dd>Last check <time dateTime={checkedAt.toISOString()}>{ukTime.format(checkedAt)}</time></dd>}
          {lastSuccessAt && state !== 'ok' && <dd>Last successful check <time dateTime={lastSuccessAt.toISOString()}>{ukTime.format(lastSuccessAt)}</time></dd>}
          {oldestOverdueAt && <dd>{task === 'email' ? 'Purchase email overdue since' : 'Payment check overdue since'} <time dateTime={oldestOverdueAt.toISOString()}>{ukTime.format(oldestOverdueAt)}</time></dd>}
        </div>)}
      </dl>
      {workerAttention && <p>{staging
        ? 'Check the background worker and its logs in Render. Confirm both services use the same PostgreSQL database.'
        : <>Check the worker terminal or start it with <code>npm run mail:worker</code> after applying the current database migrations.</>}</p>}
    </section>
    {attention > 0 && <aside className="mail-attention" aria-label="Email needs attention">
      <h2>{attention} {attention === 1 ? 'email needs' : 'emails need'} attention</h2>
      <p>Automatic delivery has stopped for these messages. They appear first in the full outbox.</p>
      {(q || page > 1) && <Link href={outboxPath}>View all email problems</Link>}
    </aside>}
    {notice && <p role="status">{notice}</p>}
    <form className="admin-search" action={outboxPath} method="get" role="search" aria-label="Find emails">
      <div className="admin-search-fields">
        <label>Recipient email<input key={q} type="search" name="q" maxLength={254} defaultValue={q} /></label>
        <button className="primary-button" type="submit">Find emails</button>
      </div>
      {q && <Link href={outboxPath}>Clear search</Link>}
    </form>
    <p role="status" aria-atomic="true">{emailCount}</p>
    <form className="mail-actions mail-refresh" action={outboxPath} method="get">
      <OutboxViewFields q={q} page={page} />
      <button className="secondary-button" type="submit">Refresh delivery status</button>
    </form>
    {messages.map(message => {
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
            <OutboxViewFields q={q} page={page} />
            <button className="primary-button">Retry this email</button>
          </form>}
          {message.needs_attention && <form action="/admin/mail/dismiss" method="post">
            <input type="hidden" name="messageId" value={message.id}/>
            <OutboxViewFields q={q} page={page} />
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
        {message.body !== null && <pre className="mail-message-body">{message.body}</pre>}
      </article>;
    })}
    <Pagination page={page} totalPages={totalPages} path={outboxPath} query={q ? { q } : undefined} />
  </section>;
}
