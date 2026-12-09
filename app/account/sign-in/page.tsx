import Link from 'next/link';
import CustomerAccessForm from '../../../components/CustomerAccessForm';
export const metadata = { title: 'Customer sign-in | Timurs', referrer: 'strict-origin' as const };
export default async function SignIn({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  return <section className="intro"><h1>Your private account</h1>
    <p>Accounts are optional. Sign in by email, without a password, to view purchase history and download your photos again.</p>
    {message && <p role="status">{message === 'sent' ? 'If this request is eligible, a secure email link will be sent. During local testing, check the private local email outbox.' : message === 'invalid' ? 'This link is invalid, expired, already used, or does not match the requested action. Request a new email.' : 'Email access is unavailable. Please try again.'}</p>}
    <h2>Sign in to an existing account</h2><CustomerAccessForm purpose="login" label="Email a sign-in link"/>
    <h2>Create an account (optional)</h2><p>Confirm your email to create your account. Earlier paid guest purchases made with that same email will appear only after verification.</p>
    <p>If you already have an account, we’ll email you a sign-in link.</p>
    <CustomerAccessForm purpose="register" label="Email a link to create my account"/>
    <p><Link href="/purchases/recover">Resend purchase access without creating an account</Link></p>
  </section>;
}
