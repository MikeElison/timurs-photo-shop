import { adminSearch } from '../../../lib/admin-search';
import { isPhotoId } from '../../../lib/catalog-validation';
import Link from 'next/link';
import Pagination from '../../../components/Pagination';
import { requireAdmin } from '../../../lib/admin-access';
import { db } from '../../../lib/db';
import { ORDER_PAGE_SIZE, pageOf, parsePage } from '../../../lib/pagination';
import { paymentIssues } from '../../../lib/payment-recovery';
import { money, type Currency } from '../../../lib/photos';
import { stripeSandboxKeyConfigured } from '../../../lib/stripe';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Test orders | Timurs' };

const ordersPath = '/admin/orders';
const ukTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
type Order = {
  id: string;
  email: string;
  photo_title: string;
  photo_collection: string | null;
  licence: 'personal' | 'commercial';
  licence_terms: string;
  amount: number;
  currency: Currency;
  status: 'pending' | 'checkout_failed' | 'paid' | 'expired';
  payment_issue: keyof typeof paymentIssues | null;
  payment_checked_at: Date | null;
  has_checkout: boolean;
  has_candidate: boolean;
  created_at: Date;
  paid_at: Date | null;
};

function orderStatus(order: Order) {
  if (order.status === 'paid') return order.payment_issue === 'photo_retired' ? 'Paid · file retired' : 'Paid';
  if (order.status === 'expired') return 'Checkout expired';
  if (order.has_candidate && !order.payment_issue) return 'Checking Stripe session';
  if (order.payment_issue) return 'Needs attention';
  return order.payment_checked_at ? 'Checkout open' : 'Awaiting payment check';
}

export default async function Orders({ searchParams }: { searchParams: Promise<{ page?: string; filter?: string; notice?: string; q?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const page = parsePage(params.page);
  const attentionOnly = params.filter === 'attention';
  const q = adminSearch(params.q);
  const orderId = isPhotoId(q.toLowerCase()) ? q.toLowerCase() : null;
  const query = { ...(q ? { q } : {}), ...(attentionOnly ? { filter: 'attention' } : {}) };
  const filterHref = (filter?: 'attention') => {
    const search = new URLSearchParams({ ...(q ? { q } : {}), ...(filter ? { filter } : {}) });
    return search.size ? ordersPath + '?' + search : ordersPath;
  };
  const result = await db.query<Order>(`SELECT id,email,photo_title,photo_collection,licence,licence_terms,amount,currency,
    status,created_at,paid_at,payment_issue,payment_checked_at,stripe_session_id IS NOT NULL AS has_checkout,
    payment_candidate_session_id IS NOT NULL AS has_candidate
    FROM orders WHERE archived_at IS NULL AND (NOT $3::boolean OR payment_issue IS NOT NULL) AND
    ($4::text = '' OR id=$5::uuid OR email=$4) ORDER BY created_at DESC,id LIMIT $1 OFFSET $2`,
  [ORDER_PAGE_SIZE + 1, (page - 1) * ORDER_PAGE_SIZE, attentionOnly, q.toLowerCase(), orderId]);
  const orders = pageOf(result.rows, page, ORDER_PAGE_SIZE);
  const stripeConfigured = stripeSandboxKeyConfigured();

  return <section className="admin">
    <Link href="/admin">← Administration</Link>
    <h1>Test orders</h1>
    <p>Amounts and licence terms are recorded at checkout. Times are shown in UK time.</p>
    {stripeConfigured && <p><strong>Check payment</strong> appears on unresolved orders with a saved Stripe checkout.</p>}
    <nav aria-label="Order filters" className="order-filters">
      <Link href={filterHref()} aria-current={attentionOnly ? undefined : 'page'}>All orders</Link>
      <Link href={filterHref('attention')} aria-current={attentionOnly ? 'page' : undefined}>Needs attention</Link>
    </nav>
    <form className="admin-search" action={ordersPath} role="search" aria-label="Find orders">
      {attentionOnly && <input type="hidden" name="filter" value="attention" />}
      <label>Order reference or buyer email<input type="search" name="q" maxLength={254} defaultValue={q} /></label>
      <button className="primary-button">Find orders</button>
      {q && <Link href={attentionOnly ? '/admin/orders?filter=attention' : ordersPath}>Clear search</Link>}
    </form>
    {params.notice === 'queued' && <p role="status">Payment check queued. Reload this page in about 30 seconds.</p>}
    {params.notice === 'unavailable' && <p role="status">This order was checked recently, already has a check in progress, or has closed.</p>}
    {!orders.items.length && <p>{q ? 'No orders match this search on this page.' : page > 1 ? 'No orders on this page.' : attentionOnly ? 'No orders need attention.' : 'No orders yet.'}</p>}
    {orders.items.map(order => {
      const status = orderStatus(order);
      return <article className={`catalogue-message order-record${order.payment_issue ? ' order-attention' : ''}`} key={order.id}>
        <div className="order-heading">
          <h2>{order.photo_title}</h2>
          <strong className="order-status">{status}</strong>
        </div>
        {order.photo_collection && <p className="order-collection">{order.photo_collection}</p>}
        <p>{money(order.amount, order.currency)} · {order.licence === 'personal' ? 'Personal licence' : 'Commercial licence'}</p>
        <dl className="order-facts">
          <div><dt>Buyer</dt><dd>{order.email}</dd></div>
          <div><dt>Order reference</dt><dd>{order.id}</dd></div>
          <div><dt>Started</dt><dd><time dateTime={order.created_at.toISOString()}>{ukTime.format(order.created_at)}</time></dd></div>
          {order.paid_at && <div><dt>Paid</dt><dd><time dateTime={order.paid_at.toISOString()}>{ukTime.format(order.paid_at)}</time></dd></div>}
        </dl>
        {order.payment_issue && <p>{paymentIssues[order.payment_issue]}</p>}
        {order.status === 'expired' && <p>This checkout expired unpaid. The buyer can start a new checkout.</p>}
        {order.status === 'paid' && <details><summary>Purchased licence text</summary><p className="licence-terms">{order.licence_terms}</p></details>}
        {order.status !== 'paid' && order.status !== 'expired' && <div className="order-actions">
          {order.payment_checked_at && <span>Last checked <time dateTime={order.payment_checked_at.toISOString()}>{ukTime.format(order.payment_checked_at)}</time></span>}
          {order.has_candidate && <p>The supplied Stripe session is awaiting verification.</p>}
          {!order.has_candidate && stripeConfigured && <form action="/admin/orders/check" method="post">
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="page" value={page} />
            {q && <input type="hidden" name="q" value={q} />}
            {attentionOnly && <input type="hidden" name="filter" value="attention" />}
            {!order.has_checkout && <label>Stripe Checkout Session ID
              <input name="sessionId" placeholder="cs_test_…" maxLength={256} autoComplete="off" required />
            </label>}
            <button className="primary-button" aria-label={`${order.has_checkout ? 'Check payment' : 'Verify Stripe session'} for ${order.photo_title}`}>{order.has_checkout ? 'Check payment' : 'Verify Stripe session'}</button>
          </form>}
        </div>}
      </article>;
    })}
    <Pagination path={ordersPath} page={page} hasNext={orders.hasNext} query={query} />
  </section>;
}
