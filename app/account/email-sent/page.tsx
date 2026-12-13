import Link from 'next/link';
import EmailRetry from '../../../components/EmailRetry';
import { isPhotoId } from '../../../lib/catalog-validation';
export const metadata = { title: 'Check your email | Timurs Photography' };
export default async function EmailSent({ searchParams }: { searchParams: Promise<{ retryAt?: string; limited?: string; requestId?: string }> }) {
  const params = await searchParams;
  const stamp = Number(params.retryAt);
  // URL timing is display-only. Requests always recheck the database limits.
  const retryAt = Number.isFinite(stamp) && stamp > 0 && stamp <= Date.now() + 3600_000 + 1000 ? stamp : undefined;
  const initialWait = retryAt ? Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) : 0;
  const limited = ['cooldown', 'hourly', 'global', 'source'].includes(params.limited ?? '') ? params.limited : undefined;
  const requestId = typeof params.requestId === 'string' && isPhotoId(params.requestId) ? params.requestId : undefined;
  return <section className="intro"><h1>{limited ? 'Please wait before trying again' : 'Check your email'}</h1>
    {limited ? <p>{limited === 'cooldown' ? 'This request was too soon after your last one.' : limited === 'hourly' ? 'The five-request hourly limit for this email address has been reached.' : limited === 'source' ? 'Too many email requests came from this connection.' : 'The shop’s email-request limit has been reached.'} No new email was requested this time.</p> : <p>If your request is eligible, we’ll email you a secure link from Timurs Photography.</p>}
    <p>Open the newest email and follow its link, then press the confirmation button. Each link works once and expires after 30 minutes.</p>
    <EmailRetry key={`${requestId}:${retryAt}`} requestId={requestId} initialWait={initialWait} retryAt={retryAt}/>
    <p>Already used a link? Request a fresh one for your next sign-in. Requests are at least 30 seconds apart, with up to five per email address per hour. Registration, sign-in and guest recovery share these limits.</p>
    <p className="image-note">During local testing, check the private email outbox. Messages reach a real inbox only when it has been configured for testing.</p>
    <p><Link href="/account/sign-in">Request another account link or correct my email</Link> · <Link href="/purchases/recover">Guest purchase access</Link></p>
  </section>;
}
