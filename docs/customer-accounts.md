# Customer accounts and guest access — local testing

The site runs locally. By default, emails stay on your Mac. No live payments
are accepted, and customer routes are disabled in production mode.

## Start

Run `npm run db:start`, then `npm run dev`. Run `npm run mail:worker` in a separate terminal to process email.
Use http://127.0.0.1:3000 consistently. Choose **My purchases** in the header.
Existing photos, prices, orders, and administrator access are preserved.

## Optional account

1. Open `/account/sign-in` and use **Create an account (optional)**.
2. Enter the email you want to verify. Requesting an email does not create an
   account and does not grant access to orders.
   A separate **Check your email** page explains the next step.
3. As administrator, inspect **Email outbox**, or open the newest matching
   private `.local-data/mail/*.txt` file after the worker runs. See [email delivery setup](test-purchases.md#email-delivery-and-retries) for an optional real inbox test.
4. Open the complete link, including its `#token=…&purpose=…` fragment. Choose
   **Create my account**. JavaScript is required to read the
   fragment. Opening the page alone does not consume the link.
   The page checks availability before offering confirmation. Used, expired, or
   incomplete links lead to **This email link can’t be used**, with one form to
   request a fresh link, rather than returning to the registration screen.
5. The verified account shows paid purchases made with that email, including
   older guest purchases and subsequent purchases. No public profile exists.
   History is paginated in groups of 20, with Previous/Next links to older orders.
6. **Download original** opens a fresh file link with five minutes to start and an hour to resume after starting. Sign out when
   finished; the server revokes that session immediately.

On subsequent visits, use **Sign in to an existing account** and confirm the
emailed link. This does not register unknown addresses automatically. Account
sessions last eight hours. Forgotten passwords are unnecessary: there are none.

New customer email subjects identify the shop explicitly: **Verify your email
for Timurs Photography**, **Your sign-in link for Timurs Photography**, or
**Your purchase-access link for Timurs Photography**. Existing outbox messages
retain the wording they had when generated.

Email matching follows the shop's existing convention: trim and lowercase the
address. We do not merge Gmail dots, plus-addresses, aliases, or different
mailboxes. There is no email-change facility in this milestone.

## Guest checkout and fresh access emails

Signed-out checkout requires only an email, not a customer account. For purchases to
appear in an existing account, use that account's verified email at checkout.
While an account or verified guest session is active, the photo page displays
**Purchasing as** with its verified email instead of asking for it again. The
server obtains that address from the session and ignores any conflicting form
email. To use a different address, sign out/end guest access first. If the session
expires while the page is open, checkout asks you to sign in again or reload for
guest checkout; it does not silently continue using a stale sign-in.
Order price/currency/licence snapshots and download rights do not depend on
whether the buyer has an account. Payment is still confirmed only by the
verified Stripe test webhook, not by the browser return page.

1. Open **Resend purchase access** in the footer or `/purchases/recover`.
2. Enter the purchase email. Every valid request receives the same on-screen
   acknowledgment, including unknown addresses and throttled requests.
3. If that address has paid purchases, the private local outbox receives a link.
4. Open it and choose **Confirm guest purchase access**. The resulting guest
   session lasts 30 minutes, shows only that email's paid orders, and can create
   resumable download links. It does not create a customer account.
5. Request another email when access expires. Expiry of an old purchase link
   does not itself end download eligibility. Existing 30-day purchase links
   continue to work until their original expiry.

All new verification email links expire after 30 minutes and can be confirmed
once. The guest session's 30 minutes starts at confirmation. A customer can
register later, verify the matching email again, and see the same orders.
Registration, recovery, and sign-in tokens cannot substitute for one another.

## Navigation and purchase information

The main menu has Collection, My purchases, customer Sign in/Sign out (or End
guest access), and Admin. Administration pages replace the shop navigation with one header menu: **Your collection**,
**Add a new photo**, Orders, Email outbox, and **Sign out of administration**.
Your collection includes drafts and published photos; Add a new photo opens a
separate protected upload page. Customer My purchases and Sign in are absent
from the administration menu. The two sign-outs revoke
only their respective sessions. An Admin link alone never grants administration.

History focuses on photographs, purchase dates, licences and downloads, without
showing amounts paid. Amounts remain recorded in orders, private purchase
receipts and the administrator order list. The purchased licence appears under
**View purchased licence**. Download wording explains
that every click creates a fresh short-lived link; it does not suggest your
purchase expires in five minutes. Ordinary text links are underlined and retain
visible keyboard focus.

New local email files have a UTC Date header based on message creation time.
New purchase emails also contain the purchase confirmation date/time from the
paid order. Previously delivered outbox messages are kept as sent. See the [outbox guide](test-purchases.md#email-delivery-and-retries) for PDF receipts, retry status, and the single-inbox test.

Regression checks cover separate sign-out, account/guest Checkout email binding,
conflicting submitted emails, expired sessions, guest checkout and email dates.
Disposable expiry tests cover both the 30-day purchase-access link and the
original-download link by setting their expiry into the past; no
waiting or alteration of real customer orders is needed.

## Boundaries and limits

- Only a verified, unexpired server session determines which email's orders can
  be listed/downloaded; submitted emails and order IDs cannot override ownership.
- Customer and administrator cookies/tables are separate. Creating a customer
  account does not grant administration, even for an administrator's email.
- Only paid orders grant downloads. Returning a photo to draft does not revoke
  an existing paid purchase. Refund/dispute workflows and final availability
  policies remain future work.
- Verification/session token tables store hashes. Plaintext verification links
  necessarily exist in private email messages. Keep the local outbox private.
- New verification and purchase-access emails put the token in a URL fragment.
  The browser clears the fragment and submits the token in a POST body. The
  development server omits legacy credential URLs and short-lived download paths
  from request logging. Keep private links and existing logs private.
- Cookies are HttpOnly and SameSite=Strict. Secure cookies require HTTPS in the
  later production implementation; these HTTP local routes cannot be deployed.
- Shared request limits cover registration, sign-in, and guest recovery: one
  request per address per 30 seconds, five per hour, and 60 total requests per hour
  across this local installation. Unknown addresses also count. Counts survive
  token consumption and process restarts. Known and unknown addresses follow the
  same request-limit behaviour; account eligibility is never disclosed.
- After requesting a link, the check-email page shows a disabled resend button
  counting down to the next permitted attempt. Refreshing recalculates the
  remaining time, not a fresh 30 seconds. Nothing is resent automatically.
  Requests made too soon show an explicit message that no new email was
  requested, the remaining wait, and the retry time in UTC. Hourly/global limits
  show their longer wait instead of a misleading 30-second countdown.
- The server calculates the most restrictive applicable wait and enforces it
  regardless of page, browser storage, or edited countdown URLs. Blocked POST
  responses include Retry-After. The URL contains timing and a random display
  identifier, never an email or access token. For convenient resending, this
  browser tab keeps the submitted email/purpose in sessionStorage for up to two
  hours; closing the tab clears it. Without JavaScript/storage, the page still
  offers links to request another email manually; server limits still apply.
- Production needs trusted client-IP throttling and delivery/abuse monitoring.
  We deliberately do not trust arbitrary X-Forwarded-For headers locally.
- Email delivery defaults to the private local outbox. Run `npm run mail:worker` for delivery and retries. Production email, backups,
  production authentication configuration, tax/policies, and deployment remain
  separate work. Customer self-service deletion is not implemented here.

## Verification

With PostgreSQL command-line tools installed:

```sh
npm test
npm run test:integration
npm run typecheck
npm run build
```

Customer integration checks create disposable synthetic orders and local emails,
then clean them up. They exercise real HTTP confirmation/logout/download routes,
single-use/expired tokens, explicit registration, normalized matching email,
old/new guest purchase history, repeat downloads, other-buyer/pending-order
rejection, session expiry, CSRF/Host checks, generic responses and throttling.
They do not charge cards or prove the external Stripe integration. Use the real
sandbox journey in [test-purchases.md](test-purchases.md) once keys are configured.

Manual checks: create an account with no orders; sign out/sign back in; make a
guest test purchase with the same email; verify it appears; recover guest access
without an account; register that buyer later; try a different email; confirm
the original order details/licence are unchanged. Use private windows or separate
browser profiles to test different customers without sharing their sessions.
