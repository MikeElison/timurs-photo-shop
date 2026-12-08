import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { CUSTOMER_COOKIE, customerPurchases } from '../../lib/customers';
import Pagination from '../../components/Pagination';
import { parsePage } from '../../lib/pagination';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your purchases | Timurs', referrer: 'strict-origin' as const };
export default async function Account({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = parsePage((await searchParams).page);
  const purchases = await customerPurchases((await cookies()).get(CUSTOMER_COOKIE)?.value, page);
  if (!purchases) redirect('/account/sign-in');
  return <section className="admin"><h1>{purchases.kind === 'account' ? 'Your purchase history' : 'Your guest purchases'}</h1>
    <p>Verified email: {purchases.email}</p>
    <p>{purchases.kind === 'guest' ? 'Guest access lasts 30 minutes. No account has been created. You can request another access email when needed.' : 'Your account includes paid purchases made with this email, including earlier guest purchases.'}</p>

    {!purchases.orders.length && <p>{page === 1 ? 'No paid purchases are associated with this verified email yet.' : 'No purchases on this page. Return to the first page to see your history.'}</p>}
    {purchases.orders.map(order => <article className="catalogue-message" key={order.id}><h2>{order.photo_title}</h2>
      <p>Order {order.id} · {order.paid_at.toISOString().slice(0, 10)}</p>
      <p>{order.licence} licence</p><details><summary>View purchased licence</summary><p className="licence-terms">{order.licence_terms}</p></details>
      {order.can_download ? <form action="/account/download" method="post"><input type="hidden" name="orderId" value={order.id}/><button className="primary-button">Download original</button></form>
        : <p>This test download has been retired.</p>}
    </article>)}
    <Pagination page={purchases.page} hasNext={purchases.hasNext} path="/account"/>
    <p>Download your originals here whenever needed. Each click creates a fresh, short-lived download link.</p>
    {purchases.kind === 'guest' && <p><Link href="/account/sign-in">Create an account (optional) for future visits</Link></p>}
    <Link href="/">Return to the collection</Link>
  </section>;
}
