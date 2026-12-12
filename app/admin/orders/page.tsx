import { collectionHref } from '../../../lib/admin-search';
import { listAdminOrderPage, orderFilters, orderStatus } from '../../../lib/admin-orders';
import { buyerLabels } from '../../../lib/buyer-labels';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import CollectionSelect from '../../../components/CollectionSelect';
import Pagination from '../../../components/Pagination';
import { requireAdmin } from '../../../lib/admin-access';
import { ORDER_PAGE_SIZE, pageCount, parsePage } from '../../../lib/pagination';
import { paymentIssues } from '../../../lib/payment-recovery';
import { money } from '../../../lib/photos';
import { stripeSandboxKeyConfigured } from '../../../lib/stripe';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Test orders | Timurs' };

const ordersPath = '/admin/orders';
const ukTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
export default async function Orders({ searchParams }: { searchParams: Promise<{ page?: string; filter?: string; notice?: string; q?: string; buyer?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const page = parsePage(params.page);
  const query = orderFilters(params);
  const { q, buyer, filter } = query;
  const attentionOnly = filter === 'attention';
  const filterHref = (filter?: 'attention') => collectionHref(ordersPath, orderFilters({ q, buyer, filter }));
  const { items: orders, total: totalOrders } = await listAdminOrderPage(query, page);
  const totalPages = pageCount(totalOrders, ORDER_PAGE_SIZE);
  if (page > totalPages) redirect(collectionHref(ordersPath, {
    ...query, ...(totalPages > 1 && { page: String(totalPages) }), ...(params.notice && { notice: params.notice }),
  }));
  const stripeConfigured = stripeSandboxKeyConfigured();
  const orderCount = `${totalOrders.toLocaleString('en-GB')}${q || buyer || attentionOnly ? ' matching' : ''} ${totalOrders === 1 ? 'order' : 'orders'}`;

  return <section className="admin">
    <Link href="/admin">← Administration</Link>
    <h1>Test orders</h1>
    <p>Amounts and licence terms are recorded at checkout. Times are shown in UK time.</p>
    {stripeConfigured && <p><strong>Check payment</strong> appears on unresolved orders with a saved Stripe checkout.</p>}
    <nav aria-label="Order filters" className="order-filters">
      <Link href={filterHref()} aria-current={attentionOnly ? undefined : 'page'}>All orders</Link>
      <Link href={filterHref('attention')} aria-current={attentionOnly ? 'page' : undefined}>Needs attention</Link>
    </nav>
    <form className="admin-search admin-filters" action={ordersPath} role="search" aria-label="Find orders">
      {attentionOnly && <input type="hidden" name="filter" value="attention" />}
      <div className="admin-search-fields">
        <label>Order reference or buyer email<input key={q ?? ''} type="search" name="q" maxLength={254} defaultValue={q} /></label>
        <button type="submit" className="primary-button">Find orders</button>
      </div>
      <CollectionSelect name="buyer" label="Buyer type" value={buyer}>
        <option value="">All buyer types</option>
        {Object.entries(buyerLabels).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
      </CollectionSelect>
      {(q || buyer) && <Link href={attentionOnly ? '/admin/orders?filter=attention' : ordersPath}>Clear search and buyer filter</Link>}
      <button type="submit" formAction="/admin/orders/export" className="order-export">Download matching orders (CSV)</button>
    </form>
    {params.notice === 'queued' && <p role="status">Payment check queued. Reload this page in about 30 seconds.</p>}
    {params.notice === 'unavailable' && <p role="status">This order was checked recently, already has a check in progress, or has closed.</p>}
    <p role="status" aria-atomic="true">{orderCount}</p>
    {orders.map(order => {
      const status = orderStatus(order);
      return <article className={`catalogue-message order-record${order.payment_issue ? ' order-attention' : ''}`} key={order.id}>
        <div className="order-heading">
          <h2>{order.photo_title}</h2>
          <strong className="order-status">{status}</strong>
        </div>
        {order.photo_collection && <p className="order-collection">{order.photo_collection}</p>}
        <p>{money(order.amount, order.currency)} · {order.licence === 'personal' ? 'Personal licence' : 'Commercial licence'}</p>
        <div className="order-summary">
          <dl className="order-facts order-details">
            <div><dt>Buyer</dt><dd>{order.email}</dd></div>
            {order.status === 'paid' && <div><dt>Buyer type</dt><dd>{order.buyer_label ? buyerLabels[order.buyer_label] : 'Not recorded'}</dd></div>}
            <div><dt>Order reference</dt><dd>{order.id}</dd></div>
          </dl>
          <dl className="order-facts order-times">
            <div><dt>Started</dt><dd><time dateTime={order.created_at.toISOString()}>{ukTime.format(order.created_at)}</time></dd></div>
            {order.paid_at && <div><dt>Paid</dt><dd><time dateTime={order.paid_at.toISOString()}>{ukTime.format(order.paid_at)}</time></dd></div>}
          </dl>
        </div>
        {order.payment_issue && <p>{paymentIssues[order.payment_issue]}</p>}
        {order.status === 'expired' && <p>{order.checkout_rejected
          ? 'Stripe declined to start this checkout. No session was created. The buyer can start a new checkout.'
          : 'This checkout expired unpaid. The buyer can start a new checkout.'}</p>}
        {order.status === 'paid' && <details><summary>Purchased licence text</summary><p className="licence-terms">{order.licence_terms}</p></details>}
        {order.status !== 'paid' && order.status !== 'expired' && <div className="order-actions">
          {order.payment_checked_at && <span>Last checked <time dateTime={order.payment_checked_at.toISOString()}>{ukTime.format(order.payment_checked_at)}</time></span>}
          {order.has_candidate && <p>The supplied Stripe session is awaiting verification.</p>}
          {!order.has_candidate && stripeConfigured && <form action="/admin/orders/check" method="post">
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="page" value={page} />
            {q && <input type="hidden" name="q" value={q} />}
            {buyer && <input type="hidden" name="buyer" value={buyer} />}
            {attentionOnly && <input type="hidden" name="filter" value="attention" />}
            {!order.has_checkout && <label>Stripe Checkout Session ID
              <input name="sessionId" placeholder="cs_test_…" maxLength={256} autoComplete="off" required />
            </label>}
            <button className="primary-button" aria-label={`${order.has_checkout ? 'Check payment' : 'Verify Stripe session'} for ${order.photo_title}`}>{order.has_checkout ? 'Check payment' : 'Verify Stripe session'}</button>
          </form>}
        </div>}
      </article>;
    })}
    <Pagination path={ordersPath} page={page} totalPages={totalPages} query={query} />
  </section>;
}
