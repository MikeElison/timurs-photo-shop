import Link from 'next/link';
import CustomerAccessForm from '../../../components/CustomerAccessForm';
export const metadata = { title: 'Resend purchase access | Timurs', referrer: 'strict-origin' as const };
export default async function Recover({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  return <section className="intro"><h1>Resend purchase access</h1>
    <p>Enter the email used for your purchases. No account or password is required.</p>
    <CustomerAccessForm purpose="recover" label="Email my purchase access"/>
    {message && <p role="status">{message === 'sent' ? 'If purchases are associated with this address, we’ll email you a secure access link. During local testing, check the private local email outbox.' : 'Purchase access is unavailable. Please try again.'}</p>}
    <p>Links expire after 30 minutes. You can request another email later; expiry of an access link does not itself end your purchased download rights.</p>
    <p><Link href="/account/sign-in">Sign in or create an account (optional)</Link></p>
  </section>;
}
