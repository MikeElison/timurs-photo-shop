import Link from 'next/link';
import CustomerAccessForm from '../../../components/CustomerAccessForm';
export const metadata = { title: 'Email link unavailable | Timurs Photography' };
export default async function LinkUnavailable({ searchParams }: { searchParams: Promise<{ purpose?: string }> }) {
  const { purpose } = await searchParams;
  const action = purpose === 'recover' ? 'recover' : purpose === 'register' ? 'register' : 'login';
  return <section className="intro"><h1>This email link can’t be used</h1>
    <p>It may have already been used, expired, or been copied incompletely. Each email link works once and lasts 30 minutes.</p>
    <p>You don’t need to start over. Any existing account and purchases are unchanged.</p>
    <h2>Request a fresh link</h2><p>Enter the same email address, then open the newest email. {action === 'recover' ? 'No account is required.' : action === 'register' ? 'If you already verified this address, the fresh link will open your existing account.' : 'Use the email you verified when creating your account.'}</p>
    <CustomerAccessForm purpose={action} label="Email a fresh link"/>
    <p><Link href="/account">View my purchases if I’m already signed in</Link></p>
    <p><Link href="/account/sign-in">Other account options</Link> · <Link href="/purchases/recover">Guest purchase access</Link></p>
  </section>;
}
