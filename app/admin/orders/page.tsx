import Link from 'next/link';
import { requireLocalAdmin } from '../../../lib/admin-access';
import { db } from '../../../lib/db';
import { ORDER_PAGE_SIZE, pageOf, parsePage } from '../../../lib/pagination';
import Pagination from '../../../components/Pagination';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Test orders | Timurs' };
export default async function Orders({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireLocalAdmin();
  const page = parsePage((await searchParams).page);
  const result = await db.query('SELECT id,email,photo_title,licence,licence_terms,amount,currency,status,created_at FROM orders ORDER BY created_at DESC,id LIMIT $1 OFFSET $2', [ORDER_PAGE_SIZE + 1, (page - 1) * ORDER_PAGE_SIZE]);
  const orders = pageOf(result.rows, page, ORDER_PAGE_SIZE);
  return <section className="admin"><Link href="/admin">← Administration</Link><h1>Test orders</h1>
    <p>Amounts and licence terms are recorded at checkout and stay fixed.</p>
    {!orders.items.length && <p>{page === 1 ? 'No orders yet.' : 'No orders on this page.'}</p>}
    {orders.items.map(order => <article className="catalogue-message" key={order.id}><h2>{order.photo_title}</h2>
      <p>{order.status} · {(order.amount / 100).toFixed(2)} {order.currency} · {order.licence}</p>
      <p>{order.email} · {order.created_at.toISOString()}</p><p>Order {order.id}</p>
      <details><summary>Purchased licence text</summary><p>{order.licence_terms}</p></details>
    </article>)}
    <Pagination page={page} hasNext={orders.hasNext} path="/admin/orders"/>
  </section>;
}
