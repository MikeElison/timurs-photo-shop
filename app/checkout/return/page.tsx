import Link from 'next/link';
export const metadata = { title: 'Test checkout return | Timurs Photography' };
export default function CheckoutReturn() {
  return <section className="intro"><h1>Stripe test checkout returned</h1>
    <p>Payment and download access are confirmed after Stripe’s verified notification arrives. Returning here alone does not confirm payment.</p>
    <p>If payment succeeded, your purchase email will be queued with a PDF receipt. During local testing, check the private email outbox or your configured test inbox.</p>
    <p>Have an account? Open <Link href="/account">My purchases</Link> using the verified email you entered before checkout. If the purchase is not visible yet, wait a moment and refresh.</p>
    <p>Checked out as a guest? Use the private link in your purchase email, or <Link href="/purchases/recover">request a fresh purchase-access email</Link>. You can also <Link href="/account/sign-in">create an account (optional)</Link> with that email to see earlier purchases after verification.</p>
    <Link href="/">Back to the gallery</Link>
  </section>;
}
