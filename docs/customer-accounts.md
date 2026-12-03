# Customer accounts and guest access — local testing

This milestone remains local-only. No emails leave your Mac, no live payments
are accepted, and customer routes are disabled in production mode.

## Start

Run `npm run db:start` to apply migration 003, then `npm run dev`.
Use http://127.0.0.1:3000 consistently. Choose **My purchases** in the header.
Existing photos, prices, orders, and administrator access are preserved.

## Optional account

1. Open `/account/sign-in` and use **Create an optional account**.
2. Enter the email you want to verify. Requesting an email does not create an
   account and does not grant access to orders.
   A separate **Check your email** page explains the next step.
3. As administrator, inspect **Email outbox**, or open the newest matching
   private `.local-data/mail/*.txt` file. Nothing arrives in Gmail yet.
4. Open the complete link, including its `#token=…&purpose=…` fragment. Choose
   **Create my account**. JavaScript is required to read the
   fragment. Opening the page alone does not consume the link.
   The page checks availability before offering confirmation. Used, expired, or
   incomplete links lead to **This email link can’t be used**, with one form to
   request a fresh link, rather than returning to the registration screen.
5. The verified account shows paid purchases made with that email, including
   older guest purchases and subsequent purchases. No public profile exists.
   History is paginated in groups of 20, with Previous/Next links to older orders.
6. **Download original** creates a new five-minute download link. Sign out when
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

Checkout still requires only an email, not a customer account. For purchases to
appear in an existing account, use that account's verified email at checkout.
Order price/currency/licence snapshots and download rights do not depend on
whether the buyer has an account. Payment is still confirmed only by the
verified Stripe test webhook, not by the browser return page.

1. Open **Resend purchase access** in the footer or `/purchases/recover`.
2. Enter the purchase email. Every valid request receives the same on-screen
   acknowledgment, including unknown addresses and throttled requests.
3. If that address has paid purchases, the private local outbox receives a link.
4. Open it and choose **Confirm guest purchase access**. The resulting guest
   session lasts 30 minutes, shows only that email's paid orders, and can create
   five-minute download links. It does not create a customer account.
5. Request another email when access expires. Expiry of an old purchase link
   does not itself end download eligibility. Existing 30-day purchase links
   continue to work until their original expiry.

All new verification email links expire after 30 minutes and can be confirmed
once. The guest session's 30 minutes starts at confirmation. A customer can
register later, verify the matching email again, and see the same orders.
Registration, recovery, and sign-in tokens cannot substitute for one another.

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
- New verification tokens use URL fragments, which are not sent in HTTP request
  URLs, and the browser clears the fragment after reading it. Do not share links
  or screenshots containing them. Existing purchase/download URLs still contain
  bearer credentials; development request logs must remain private.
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
- Email delivery remains the private local outbox; opening the admin outbox or
  `npm run mail:flush` retries local delivery. Real transactional email, backups,
  production authentication configuration, tax/policies, and deployment remain
  separate work. Customer self-service deletion is not implemented here.

## Verification

With PostgreSQL and the development server running:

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
