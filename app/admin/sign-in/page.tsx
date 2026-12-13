import { adminAuthenticatorRequired, validToken } from '../../../lib/security';
import AdminEmailConfirmation, { ConfirmAdminSignIn } from '../../../components/AdminEmailConfirmation';
export const metadata = { title:'Administrator sign-in | Timurs', referrer:'strict-origin' as const };
export default async function SignIn({searchParams}:{searchParams:Promise<{token?:string;message?:string}>}) {
  const {token,message}=await searchParams;
  const requireAuthenticator = adminAuthenticatorRequired();
  const invalidMessage = requireAuthenticator
    ? 'Sign-in could not be confirmed. Reopen the email link and enter a fresh code from your authenticator app. If the link has expired, request a new one.'
    : 'This sign-in link is invalid, expired, or already used. Request a new one.';
  return <section className="intro">
    <h1>Administrator sign-in</h1>
    <p>Sign in with an authorised administrator email address.</p>
    {validToken(token) ? <ConfirmAdminSignIn token={token} requireAuthenticator={requireAuthenticator} /> :
      <AdminEmailConfirmation requireAuthenticator={requireAuthenticator}>
        <form action="/auth/request" method="post" className="photo-form">
          <label>Email address<input type="email" name="email" autoComplete="email" required maxLength={254}/></label>
          <button className="primary-button">Email a sign-in link</button>
        </form>
      </AdminEmailConfirmation>}
    {message && <p role="status">{message === 'sent' ? 'If this email is authorised, a sign-in email has been queued. In local mode, check the private outbox once the email worker has processed it.'
      : message === 'invalid' ? invalidMessage : 'Sign-in is unavailable. Try again or contact the shop’s maintainer.'}</p>}
    {process.env.NODE_ENV === 'development' && <p>For local setup, authorise an address with <code>npm run admin:add -- your-email@example.com</code> and start <code>npm run mail:worker</code>.</p>}
  </section>;
}
