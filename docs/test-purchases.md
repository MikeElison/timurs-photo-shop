# Local sign-in and test purchases

This milestone runs on your Mac and accepts Stripe sandbox transactions. Email defaults to a private local outbox, with optional delivery to a single development inbox. The implementation is for local testing.

## 1. Start and sign in

```sh
npm install
npm run db:start
npm run dev
```

Use **http://127.0.0.1:3000** consistently. If you intentionally change the port/host, set `APP_URL` in `.env.local` to that exact loopback origin and restart Next.js. Do not use a tunnel.

Your administrator address has already been authorised in the local database. On a new machine, authorise it from the terminal:

```sh
npm run admin:add -- your-email@example.com
```

Start `npm run mail:worker` in another terminal. Open `/admin/sign-in`, enter the authorised address, and request a link. Open the newest `.txt` email in `.local-data/mail/` using VS Code or Finder, follow its link, then choose **Confirm sign-in**. The link expires after ten minutes and works once. An admin session expires after 30 minutes without an admin action or page visit, with an eight-hour maximum. The automatic outbox status checks are passive. **Sign out** revokes that session immediately. Unauthorised emails receive the same on-screen response. Each authorised address can request up to five sign-in links in 15 minutes.

The allowlist and sessions live in the ignored local database, not Git. Any person with full access to your Mac's private files/database can inspect the local outbox; it is a development substitute for actual email delivery. There is no public admin registration.

Signed-in administration now has **Orders**, **Email outbox**, and **Sign out** links. Authentication is checked again by every upload/edit/rate action and every draft-preview request.

## 2. Create your Stripe test environment

You can use Michael's own Stripe sandbox now, before Timurs creates his account. Create/sign in to your [Stripe account](https://dashboard.stripe.com/), open the account picker, choose **Sandboxes**, and create a general sandbox called **Timurs shop development**. This is isolated test data: no live payment or bank payout setup is required for this milestone. Obtain that sandbox's standard secret API key from its API keys page; it starts with `sk_test_`. Add it to the ignored `.env.local`, never to source code or chat:

```dotenv
LOCAL_CATALOG=1
APP_URL=http://127.0.0.1:3000
STRIPE_SECRET_KEY=sk_test_your_actual_test_key
STRIPE_WEBHOOK_SECRET=whsec_your_actual_listener_secret
```

The webhook secret comes from the listener in the next step. Preserve your existing `.env.local` settings. No publishable key is needed for this hosted Checkout integration.

The official Stripe CLI 1.51.1 was installed on this Mac during this milestone. On another Mac with Homebrew, install it using `brew install stripe`. See the [official installation options](https://github.com/stripe/stripe-cli#installation).

### Recommended local listener

After saving `STRIPE_SECRET_KEY`, run this in a separate terminal and leave it running:

```sh
npm run stripe:listen
```

The helper uses the same sandbox key as the app, so a separate CLI login is not needed. It forwards only the two supported Checkout events to the loopback `APP_URL`, stores CLI configuration privately under `.local-data/stripe-cli/`, and saves the listener's signing secret into `.env.local` without printing either secret. It preserves other environment settings. Restart `npm run dev` after the first connection, then run `npm run stripe:check -- --online`. Keep the app, Stripe listener, and email worker running during purchases. Ctrl+C stops the listener; start it again for your next testing session. A missing/disconnected listener prevents new payments from being fulfilled until a valid event is delivered.

### Alternative: manual CLI login and listener

For CLI versions newer than 1.50.0, the account's Administrator or IAM Admin must first enable CLI access in the selected environment: **Settings → Team and security → MCP and CLI access**. Then authenticate:

```sh
stripe login
stripe login list
```

Approve the browser pairing request yourself, selecting the intended sandbox. Use `stripe switch` if the CLI has selected a different account/environment. Your local `STRIPE_SECRET_KEY` and the listener must refer to **the same sandbox**. Do not enable live access for this milestone and do not add `--live` to commands. See [Stripe CLI login](https://docs.stripe.com/cli/login).

Keep this running in a separate terminal:

```sh
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to http://127.0.0.1:3000/api/stripe/webhook
```

Copy the listener's `whsec_…` secret into `.env.local`, then restart Next.js (Ctrl+C, then `npm run dev`). Use the secret displayed by this listener, not a Dashboard webhook endpoint's secret. Stripe documents that listener secrets persist across restarts, but check the displayed value when changing CLI accounts or configuration. No public webhook endpoint or tunnel is needed locally. See [Stripe's local listener](https://docs.stripe.com/cli/listen).

Check setup without printing credentials:

```sh
npm run stripe:check
npm run stripe:check -- --online
```

The first command checks the local origin, test-key format, signing-secret format, and CLI installation. The optional online check makes a read-only Stripe test-balance request to verify that Stripe accepts the API key. Missing settings make the command exit with code 1. Neither check proves that the listener is connected or that a purchase works; complete the journey below. The checker never prints key values or SDK exception details.

Without both keys configured, the site explains that test checkout is unavailable. This implementation accepts standard `sk_test_` keys, not `sk_live_`, restricted `rk_test_`, or temporary claimable-sandbox `rkcs_test_` keys. Use the standard key from your own general sandbox for these instructions. Never put a key in a `NEXT_PUBLIC_` variable.

## 3. Exercise the full journey

1. Sign in as administrator, upload a photo, choose prices, and publish it. The original three sample illustrations cannot be purchased.
2. Open that photo's public details page. Choose the currency and licence, read and accept the selected licence draft, enter a test buyer email if checking out as a guest, and click **Buy licence**. The footer links to both drafts. Earlier orders keep their recorded licence wording.
3. On Stripe's test Checkout page, use [Stripe's documented test details](https://docs.stripe.com/testing), such as `4242 4242 4242 4242`, a future expiry, and any three-digit CVC. No real card or funds are involved.
4. Wait for the verified webhook to mark the order paid. The browser's return page never grants access itself.
5. In administration, inspect **Orders** and **Email outbox**. A paid order queues one purchase email with a PDF receipt. With the local transport, the worker writes matching `.txt` and `.pdf` files to `.local-data/mail/`. The protected outbox also offers **Download PDF receipt**.
6. Open the private purchase-access URL from that email. It displays the recorded price, currency, and test licence terms. **Download original** creates a file link and starts streaming the exact original. If a transfer is interrupted, try **Resume** in the browser’s downloads list.
7. Use the purchase-access email link again to generate another download URL. Try a random or expired download token and confirm it fails. Return the photo to draft: a previously paid purchase should still work.
8. For account history, create and verify an optional account using the same email entered in the shop's purchase form. **My purchases** must show earlier guest purchases and allow repeat downloads. Another verified address must not see them. The return page links to both account history and guest recovery.

Repeat successful Checkout for personal and commercial licences in GBP, EUR, and USD. Compare the amount shown by Stripe with the saved catalogue price and the order snapshot; changing the catalogue later must not change the purchased terms/price.

Photo detail pages show original dimensions and aspect ratio when recorded. Uploads made after migration 012 also show the file format, download size and any recognised embedded colour profile. An older photo with unknown original dimensions shows labelled preview dimensions.

In **Admin → Your collection**, choose **Use as lead photo** on a published photo. It stays first as more photos are uploaded. Clearing the selection or returning that photo to draft restores the automatic choice of the newest published upload.

Use **Unpublish photo** for everyday withdrawal. It returns the photo to draft, blocks new checkouts, and preserves downloads for previous purchases. A checkout already open in Stripe can still complete. To restore the listing, select **Published** in the photo's **Visibility** field and save.

### Reset uploaded test photos

Use this only to reset a test catalogue. On your Mac, run `npm run db:start`, then `npm run photos:reset:test -- --local` to see the local counts. In the Render staging web service's Shell, use `npm run photos:reset:test -- --staging` to see the staging counts. Add `--apply` to permanently remove the selected catalogue's original and preview files and retire their past downloads. Existing orders and receipts remain available. The commands use the corresponding environment and apply to both published photos and drafts. Run the current database migrations before using the command. The reset stops if any target photo has unresolved test checkouts. If file removal is interrupted, rerun with **--resume** in place of **--apply** so newly uploaded photos are excluded.

The S3 reset checks whether bucket versioning was enabled. It requires `s3:GetBucketVersioning` on the configured bucket, plus scoped version listing and deletion permissions if the bucket is versioned. On storage errors, investigate the failed files and use `--resume` to finish removing already retired files.

Also check these Stripe scenarios:

- **Declined card:** `4000 0000 0000 0002`. The failed attempt must not produce paid access or a purchase email. Retry with a documented successful test card if desired.
- **3-D Secure:** `4000 0025 0000 3155`. Complete the test authentication challenge; only a verified paid session grants access. See [Stripe's test card scenarios](https://docs.stripe.com/testing).
- **Cancel:** use Checkout's return/back link before paying. The order stays unpaid and grants no access. It can remain open until Stripe expires the session. After the payment worker checks it, the Orders page shows **Checkout expired**.
- **Repeated notification:** after a successful purchase, replay that Checkout event using Stripe's available event tools; the order and purchase-email count must remain unchanged. Automated regressions also cover repeated/concurrent notifications.
- **Listener stopped:** with the local email worker running, stop `npm run stripe:listen` and complete a test checkout created by this shop. After about two minutes plus the next worker check, the paid order should appear and one purchase email should arrive. Restart the listener. Replaying the notification for this same session should leave the order and email count unchanged.

Record which sandbox and scenarios were checked, without copying credentials or private access URLs into the record.

### Payment recovery and the Orders page

Run `npm run db:start` to apply the current migrations locally and restart `npm run mail:worker`. The worker also checks payments when a Stripe sandbox API key is configured. It first gives Stripe's webhook two minutes to arrive, then looks for due orders about every 30 seconds. Open sessions and temporary Stripe failures are checked again after five minutes. A completed session with unconfirmed payment is checked again after 15 minutes. Delivery and payment checks run independently.

In **Admin → Orders**, use **Needs attention** to see issues that may require investigation. **Check payment** brings forward the next check for an unresolved order with a saved Stripe session. For an order without a saved session, use the order reference to locate the checkout in the same Stripe sandbox. Enter that Checkout Session ID (`cs_test_…`) and queue a check. Reload after the worker has had about 30 seconds to pick it up.

The worker checks the order reference, amount and currency before linking the session. A verified paid session fulfils the order once. A verified expired and unpaid session closes the attempt. A missing or mismatched session leaves the order unresolved for investigation. A verified late payment still takes precedence over an earlier checkout status.

For staging, set `STRIPE_SECRET_KEY` on the existing Render email worker as well as the web service. Both must use the same Stripe sandbox. Apply the current migrations, including `017_unbound_payment_recovery.sql`, before starting the updated services. Confirm the worker log shows `Stripe sandbox payment recovery running.` [Stripe Checkout session status](https://docs.stripe.com/api/checkout/sessions/object#checkout_session_object-status)

Purchase-access links last 30 days in the test shop. A generated file link has five minutes to start a transfer. After the first successful file request, that link works for one hour from the start. Every resumed request checks that the order is paid and that the original is still entitled for download. Keep both links private because anyone with a valid link can use it. Final licence wording is still pending and all recorded licences are clearly marked TEST.

### Verify download resumption

Apply migration 021. Start a download from a paid test order and interrupt it with the browser’s download controls if available. Choose **Resume** on that download and confirm the finished file matches the original. For a fresh transfer after the one-hour window, use **Download original** again from purchase access or **My purchases**. The shop serves byte ranges from local storage or private S3. Automated checks also interrupt a local transfer, request the remaining bytes, and compare the reassembled file byte for byte. [HTTP range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests)

## Later: switch to Timurs's account

Timurs owns his Stripe account and invites Michael's existing Stripe login to its sandbox. This does not link Michael's separate merchant account to his. Switch the CLI to Timurs's sandbox, replace the local API key and listener signing secret privately, restart Next.js, and rerun the setup check and the purchase matrix. Test data and keys are isolated between sandboxes; do not migrate Michael's test orders into production. Current Checkout creates inline prices, so it does not depend on Product/Price IDs from Michael's account. Live keys, activation, tax/consent policies, refunds/disputes and production webhooks require a later launch milestone.

## Implementation and failure recovery

- PostgreSQL stores order snapshots, including email, photo title, licence text/version, currency, integer amount, test Checkout session, and payment state. Changing photo prices later does not change an existing order.
- Prices always come from the server-side published catalogue. Client-submitted amounts are not used. Originals remain outside `public/`.
- Checkout retries for the same selection and buyer reuse one order and Stripe idempotency key. Tabs that share browser storage and support Web Locks can reuse the same open session. Browsers without Web Locks keep retries in the current tab. Reload the photo page to review a changed price before continuing. Independent browsers can start independent purchases.
- The test shop enforces £0.30, €0.50 and US$0.50 minimums for each licence. Stripe's actual minimum can depend on settlement currency and conversion. Confirm these floors again against Timurs's account before launch.
- Fulfilment locks the order row and validates a retrieved, paid, test-mode Stripe session against its recorded amount, currency, session ID, and metadata.
- If Checkout creation has an uncertain response or the session ID could not be saved, the verified paid session can recover the order. Recovery requires matching order metadata and client reference as well as amount/currency; a conflicting saved session is rejected. A creation failure is not treated as proof that Stripe can never confirm payment.
- The webhook verifies Stripe's signature over the raw request body. Duplicate or concurrent payment notifications do not create duplicate entitlements or emails.
- Payment confirmation, access, and the email queue record commit together. The Stripe webhook can acknowledge completion as soon as that transaction commits. The separate worker delivers email and records retry status.
- Purchase/access/download token hashes are stored in entitlement tables. Plaintext access links exist in the private email outbox, as they would in actual emails. Session cookies are HttpOnly and SameSite=Strict. The local HTTP development cookie is not Secure; internet deployment requires HTTPS and a deployment-specific security review.
- New administrator sign-in and purchase-access emails use a `#token=…` fragment. The browser clears it and submits the credential in a POST body. Older emailed links retain their original lifetime. Next.js development request logging omits legacy credential URLs and download paths. Keep private links and existing logs private, and verify log filtering again on the deployed host.
- Unpaid and mismatched sessions cannot grant access. Pending/cancelled attempts do not receive purchase emails. Authentication, checkout, and downloads are disabled in production mode for this local milestone.
- Optional verified customer accounts, purchase history, verified email-based access to earlier guest purchases, and guest access recovery are now implemented locally. See [Customer accounts and guest access](customer-accounts.md). Refunds/disputes, tax handling, final policies, production email and monitoring, and deployment remain later work.

## Verification

With PostgreSQL tools installed and on your PATH, run:

```sh
npm test
npm run test:integration
npm run test:uploads:http
npm run build
npm run typecheck
```

Integration tests start a throwaway database and web server with synthetic Stripe sessions, generated images and a test admin session, then clean up. The normal catalogue and its lead photo are outside the test environment. They test the actual sign-in cookie/logout and download HTTP handlers. `tests/integration/stripe-http.test.ts` additionally exercises the Checkout and webhook request handlers using the real Stripe SDK with an isolated fake HTTP transport: all six price combinations, server-authoritative amounts, snapshots, idempotency keys, invalid input, draft exclusion, API failures, raw signatures, stale/tampered/live/oversized events, retrieved payment facts, and concurrent fulfilment. This makes no requests to Stripe and does **not** prove that an actual Stripe Checkout payment/webhook works. Run the full journey above after configuring a real Stripe test account.

### Sandbox verification — 6 December 2026

Verified in Michael's **Timurs shop development** sandbox using a generated, clearly labelled disposable illustration:

- Seven actual hosted Checkout payments: personal and commercial in each of GBP/EUR/USD, plus a successful test 3-D Secure challenge. Catalogue, Stripe session and paid order amounts/currencies matched.
- Stripe CLI delivered actual completion events to the local webhook with HTTP 200; seven paid orders produced exactly seven local purchase emails.
- A declined card and an abandoned/back-link Checkout attempt stayed unpaid, with no purchase email or download entitlement. Their open Checkout sessions were expired after the checks.
- A genuine Stripe event was retrieved, signed locally with the listener secret, and posted twice concurrently to the actual HTTP endpoint. No duplicate purchase email appeared. Altering the body while retaining the signature returned HTTP 400. This is a local replay check, not a claim that Dashboard delivery retries were exercised.
- Downloaded bytes matched the original upload, including after returning the photo to draft. Guest email recovery showed the paid history without creating an account.
- Later registration with the verified matching email exposed all seven earlier paid guest purchases and allowed repeat downloads. Another verified account could neither see nor download them; logout revoked the account session.

The disposable local photo, orders, accounts, sessions and outbox emails were removed after verification. Completed test payments remain in Stripe's sandbox history. No live payment or internet email delivery was enabled. Automated verification also passed: 26 unit tests, 10 integration tests, production build, TypeScript and local HTTP checks.

For your own manual purchase, use a published upload and your own account's verified email. Keep `npm run dev`, `npm run stripe:listen`, and `npm run mail:worker` running in separate terminals. With default settings, look for your email and PDF in the protected outbox. Repeat the sandbox journey when changing Stripe accounts or moving to staging.


## Email delivery and retries

Run `npm run db:start` after updating to apply the queue migration. Start `npm run mail:worker` in its own terminal alongside the development app. Queued emails stay in PostgreSQL if you stop either process. Start the worker again to process work that is due, or run `npm run mail:flush` for one batch. Opening the outbox shows status and leaves delivery to the worker.

New paid test orders receive one email with access links and a PDF made from the recorded order details. It includes the order number, buyer email, date, photograph title and collection, amount and currency, and purchased test licence. The title and collection are recorded at checkout. Earlier emails are kept as originally sent.

The worker waits 15 seconds, 45 seconds, two minutes, then four minutes after successive temporary failures. It also respects provider throttling and stops if a retry would send an expired link. A permanent refusal or exhausted retries puts an **Email needs attention** warning beside the Admin menu link. In **Email outbox**, affected messages are highlighted and shown first with the reason. Once a warning has been dealt with, choose **Dismiss warning** to clear it from the badge and keep the email and failure reason in the outbox. After fixing a delivery issue, choose **Retry this email** when offered. The worker keeps the same request key and PDF bytes when retrying a purchase email. If a link has expired, use the relevant sign-in or purchase-access recovery page to request a fresh email. If the provider's retry window has closed, check its activity before arranging fresh access.

### Check the worker

After applying migration 021 and starting the updated worker, sign in to **Admin → Email outbox**. **Worker status** shows separate recent checks for email delivery and payment recovery. **Active** means the worker recently checked for jobs. Individual email failures stay visible in the outbox and individual payment problems stay visible in Orders.

If the worker stops recording progress, the **Worker needs attention** badge appears after about 90 seconds for email and three minutes for payment recovery, plus the next menu refresh. **Refresh delivery status** updates the details on the page. A local worker can run email delivery with Stripe paused. If payment recovery is expected, check the worker’s Stripe sandbox key. For missing or failed checks on staging, review the background worker’s logs, verify both services point to the same PostgreSQL database, and confirm migration 021 has run. The worker records checks in PostgreSQL, which the web service reads. [Render background workers](https://render.com/docs/background-workers)

The same panel flags purchase emails at least three minutes past their next due time and payment checks at least five minutes overdue, even while the worker is reporting progress. Use the outbox and **Orders → Needs attention** to investigate. Jobs waiting for a scheduled retry or being processed are outside the overdue counts.

### Test delivery to a real inbox

1. Create a Resend account using a test inbox you control. Create a sending API key and save it directly in ignored `.env.local` as `RESEND_API_KEY`.
2. In that same file, set `MAIL_TRANSPORT=resend` and `MAIL_TEST_RECIPIENT` to the address registered with Resend. Leave `MAIL_FROM` unset to use `Timurs Photography <onboarding@resend.dev>`. Resend's built-in sender supports tests to the account's own address. [Resend test sender rules](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)
3. Restart the dev server and email worker. Request a new customer verification email for that inbox. Then use the same address for a new Stripe sandbox purchase and check the links and PDF in your inbox.
4. Set `MAIL_TRANSPORT=local` and restart both processes when you want local-only email again. Only newly queued messages for the matching test address use Resend. Other addresses and previously queued local emails stay in the private outbox.

**Accepted by email provider** means Resend acknowledged the API request. Check the inbox for delivery and open the test links on the Mac running the app. Bounce handling, a verified shop sender domain, and production monitoring are separate launch work.

## Private staging

Staging is a hosted test copy. It takes Stripe sandbox payments and keeps the site behind a shared access password. The browser prompts for username `staging` and the password. This opens the test shop. Signing in to administration still requires its separate allowlisted email link. Use a fresh database, a separate private S3 bucket, and disposable sample photographs.

### Hosting setup

Use a Node.js 24 host with an HTTPS web service, a continuously running worker, and PostgreSQL with verifiable TLS. Configure the host to redirect HTTP to HTTPS, use its assigned hostname as the request Host, and keep the app's internal port off the public network. With direct S3 uploads, original files go from the browser to S3 and the web service receives the photo details. For uploads through the web service, allow request bodies up to the app's 52 MiB proxy buffer. The form action accepts up to 51 MiB including the fields and multipart overhead for a JPEG or PNG up to 50 MiB. Use a TCP health probe for the app port if your platform supports it. Keep staging logs private and avoid logging Authorization headers, email-link requests, and download paths.

Enter the following in the host's private service settings. Give the web service and worker the same staging origin and database.

- `STAGING_MODE=1` and `APP_URL` set to the host's HTTPS origin, with no path. Generate an access password with `openssl rand -hex 32` and set `STAGING_ACCESS_PASSWORD`.
- `DATABASE_URL` for the separate staging database. The app verifies the database certificate and hostname. Use the fully qualified database hostname and a trusted certificate. For a private CA, supply its PEM as `DATABASE_CA_CERT`.
- `PHOTO_STORAGE=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`. Scope the credentials to the staging bucket and keep S3 Block Public Access enabled. Leave `S3_ENDPOINT` unset for AWS.
- `STRIPE_SECRET_KEY` from your Stripe sandbox and `STRIPE_WEBHOOK_SECRET` from the staging endpoint described below.
- `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` and `MAIL_TEST_RECIPIENTS` for a comma-separated list of approved inboxes. Set the same mail settings on the staging web service and worker. A list takes precedence over the existing `MAIL_TEST_RECIPIENT` single-inbox setting. Multiple inboxes require `MAIL_FROM` on a [verified Resend sending domain](https://resend.com/docs/dashboard/domains/introduction). The default sender delivers to the inbox registered with Resend. The worker checks these settings before taking jobs from the queue. To open links from the shared staging outbox, use a disposable customer address ending in `.invalid`.

Use Python 3.11 or newer for `python3` on the web service at build time and runtime. Set the web service build command to `npm ci && npm run raw:setup && npm run build`. The RAW setup installs the renderer used when an uploaded RAW file lacks a usable embedded JPEG. See [RAW preview renderer setup](object-storage.md#install-the-raw-preview-renderer).

Run `npm run db:migrate:staging` as a release step before starting the service. Use `npm run start:staging` as the web start command and `npm run mail:worker` as the worker command. In the web service Shell, run `npm run admin:add:staging -- your-test-inbox@example.com` for each approved inbox that should also have administrator access. Each administrator can request their own sign-in link.

In your Stripe sandbox, register an HTTPS snapshot webhook at `APP_URL` followed by `/api/stripe/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Store this endpoint's signing secret in the hosting settings. Stripe calls this endpoint without the browser password and must pass signature verification. [Stripe webhook setup](https://docs.stripe.com/webhooks)

### Rehearse the launch security controls

Apply migrations 022–024 and deploy the web service and worker. For an authenticator rehearsal, generate a 32-byte hex secret with `openssl rand -hex 32` and store it privately as `ADMIN_MFA_ENCRYPTION_KEY` on the Render web service. For each authorised administrator, run the following in the web service Shell with that administrator present.

```sh
npm run admin:mfa -- --staging their-email@example.com
```

Enter the setup key displayed in the Shell into the administrator’s authenticator app as a time-based entry, then enter the app’s six-digit code in the Shell. Keep the setup key in the administrator’s hands. After both administrators have enrolled, set `ADMIN_MFA_REQUIRED=1` on the web service and deploy it. Each administrator then opens a fresh email link and confirms with the current authenticator code. An authorised operator can repeat enrolment in the private Shell after verifying an administrator’s identity if they replace or lose their device. Enrolment revokes that administrator’s previous sessions and sign-in links. [OWASP guidance on MFA](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)

Guest recovery has its own shop-wide email quota. After verifying that all permitted requests enter through Render’s trusted Cloudflare ingress, you can also set `TRUST_RENDER_CLIENT_IP=1` and a separate `ACCESS_RATE_LIMIT_KEY` generated with `openssl rand -hex 32` on the web service. The customer-email limiter uses a keyed fingerprint of Render’s `CF-Connecting-IP` in its one-hour quota. The next request or the worker's five-minute maintenance pass removes expired counters. Apply external traffic limits using the production ingress configuration. [Render ingress](https://render.com/articles/how-render-handles-ddos-attacks), [Cloudflare header trust](https://developers.cloudflare.com/fundamentals/reference/http-headers/#visitor-ip-headers)

Admin actions write `admin_action` entries to the web service logs with a hashed administrator identifier and the affected record’s ID where applicable. Review access to those logs and confirm the host’s own request logs redact download credentials. Once the email retention policy is approved, set `REDACT_EXPIRED_MAIL_LINKS=1` on the background worker to redact expired links from delivered or terminally failed outbox records. Delivery status, receipt content and PDFs stay available. [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)

### Verify on the host

Run `npm run staging:check:http` from an environment that has the staging settings. It checks the password gate, admin boundary, same-origin protection, and webhook signatures. It submits a signed event type the shop ignores, so it creates no order. Then upload a disposable sample photo, verify the draft is private, publish it, and make a sandbox purchase. Confirm you receive the PDF and can download the exact original. Test guest recovery and purchase history using the same verified address. Repeat from a second browser session and verify the hosting worker continues processing when your Mac is offline.
