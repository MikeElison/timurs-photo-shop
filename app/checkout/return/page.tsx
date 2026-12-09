import Link from 'next/link';
import CheckoutStatus from '../../../components/CheckoutStatus';

export const metadata = { title: 'Test payment status | Timurs Photography' };
export default function CheckoutReturn() {
  return <section className="intro"><h1>Test payment status</h1>
    <CheckoutStatus />
    <p>If you checked out with an account, you can also check <Link href="/account">My purchases</Link>.</p>
    <p>If you checked out as a guest, use the private link in your purchase email. You can <Link href="/purchases/recover">request a fresh access email</Link> using the address you entered at checkout.</p>
    <Link href="/">Back to the gallery</Link>
  </section>;
}
