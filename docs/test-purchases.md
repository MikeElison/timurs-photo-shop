# Local development and private staging runbook

Use this runbook to start the shop, configure test services, verify purchases and diagnose problems. For everyday Admin and buyer steps, see [Timurs’s Admin guide](timurs-admin-guide.md). For current behavior and limits, see [shop architecture](shop-architecture.md). The [handover and go-live checklist](production-handover-and-launch.md) covers opening real sales.

## Start locally

Use Node.js 24 and put the PostgreSQL command-line tools, including `initdb` and `pg_ctl`, on your PATH. From the project directory, install the locked dependencies and create a local settings file on first setup.

```sh
npm ci
cp .env.example .env.local
```

Keep your existing `.env.local` if you have one. Leave `LOCAL_CATALOG=1` and `APP_URL=http://127.0.0.1:3000` for the default local setup. Keep keys in this ignored file. On first setup and whenever you resume development, run:

```sh
npm run db:start
npm run dev
```

Open <http://127.0.0.1:3000>. Use the same loopback origin in your browser and `APP_URL`. After changing local settings, restart Next.js and any worker that uses them. With the catalogue disabled or the database unavailable, you may see the sample gallery or **Local test functionality is unavailable**. Check `LOCAL_CATALOG`, the origin and the database.

The database command starts a project cluster under `.local-data/` using a private Unix socket and applies outstanding migrations. Running it again preserves the catalogue. Stop the web server and worker with Ctrl+C in their terminals. Run `npm run db:stop` when you also want to stop PostgreSQL. The database and uploaded files stay on disk.

On a fresh database, authorise your administrator address and start the worker in a separate terminal:

```sh
npm run admin:add -- your-email@example.com
npm run mail:worker
```

Open **Admin**, request a link for the authorised address, then open the latest matching email in `.local-data/mail/` using Finder or your editor. Follow the whole link and choose **Confirm sign-in**. Keep outbox files and emailed links private. Local photos, the database, the outbox and `.env.local` are outside Git.

## Create your Stripe sandbox

1. Sign in to the [Stripe Dashboard](https://dashboard.stripe.com/). In the account picker, choose **Sandboxes** and create a general sandbox for this shop. Michael can use his sandbox for development. Timurs can later grant Michael named access to his own. [Stripe sandbox access](https://docs.stripe.com/sandboxes/dashboard/manage-access)
2. In the sandbox's API keys page, copy its standard `sk_test_…` secret into `STRIPE_SECRET_KEY` in `.env.local`. Keep it out of Git, chat and any `NEXT_PUBLIC_` setting. The current integration expects a standard sandbox secret key, including when using hosted Stripe Checkout. A publishable key is unnecessary. [Stripe API keys](https://docs.stripe.com/keys)
3. Install the CLI. On macOS with Homebrew, use `brew install stripe-cli`. The installed command is `stripe`. [Stripe CLI installation](https://docs.stripe.com/cli/install) · [Homebrew formula](https://formulae.brew.sh/formula/stripe-cli)
4. With the test key saved, run this in a separate terminal and keep it running.

```sh
npm run stripe:listen
```

The helper uses the same sandbox key as the app, forwards both supported Checkout events to the loopback webhook, and saves the listener's signing secret to `.env.local`. Its CLI configuration stays under `.local-data/stripe-cli/`. Restart Next.js when the helper first sets or changes the secret. The web app, email worker and webhook listener can run in three terminals.

```sh
npm run stripe:check
npm run stripe:check -- --online
```

The first command checks the origin, key formats and CLI installation. The second also makes a read-only test balance request with the configured key. A passing result confirms configuration and, with `--online`, that Stripe accepts the key. Exercise Checkout to verify listener delivery and purchases. If either key is missing, published details explain that test checkout is unavailable.

### Use the Stripe CLI manually

Use this option if you need to pair the CLI with your Stripe login. With CLI versions newer than 1.50.0, an administrator or IAM administrator must enable CLI access for the intended environment under **Settings → Team and security → MCP and CLI access** first. Approve your own browser pairing request and select the sandbox that supplied `STRIPE_SECRET_KEY`. [Stripe CLI login](https://docs.stripe.com/cli/login)

```sh
stripe login
stripe login list
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to http://127.0.0.1:3000/api/stripe/webhook
```

Use `stripe switch` if the CLI is connected to a different sandbox. Adjust the forwarding address if you changed the loopback `APP_URL`. Save this listener's displayed signing secret as `STRIPE_WEBHOOK_SECRET` in `.env.local`, then restart Next.js. The local listener and the hosted webhook destination have separate signing secrets. [Stripe CLI listener](https://docs.stripe.com/cli/listen)

### Later switch to Timurs’s account

After Timurs invites your Stripe login to his sandbox, replace the local test key and use a listener connected to that sandbox. On staging, give the web service and worker the new sandbox key and set the web service's signing secret for the new staging destination. Restart or redeploy the affected services and complete the purchase matrix below. Use a separate staging database if keeping purchase and recovery history from the previous sandbox. The app creates inline prices, so there are no Stripe Product or Price IDs to move. Keep sandbox orders with their test environment.

## Verify a sandbox purchase

Follow [Practise on staging](timurs-admin-guide.md#practise-on-staging) for the visible upload, checkout, purchase and repeat-download steps. The same customer actions work locally when the listener is connected. Use a clearly labelled published upload and Stripe's test card `4242 4242 4242 4242`, a future expiry and any three-digit CVC. The bundled sample illustrations cannot be bought. [Stripe test cards](https://docs.stripe.com/testing#how-to-use-test-cards)

| Check | What to look for |
| --- | --- |
| Both licences in GBP, EUR and USD | Each selected amount and currency matches the saved price, Stripe Checkout, the paid order, email and PDF. Edit a catalogue price afterward and confirm the earlier receipt and licence are unchanged. |
| Guest, account and buyer privacy | Start as a signed-out buyer with a fresh test address. Buy, recover access as a guest, then register and verify that exact address. The prior order appears in **My purchases**, and a different verified address cannot access it. Try signing out, reopening a used link and requesting a fresh sign-in. |
| Original delivery | Open the purchase link, download the exact original and compare with the upload. [Verify download resumption](#verify-download-resumption) and check expired and invalid links using the disposable tests. Unpublish the photo and confirm that the signed-out gallery hides it and the earlier buyer can still download it. |
| RAW with a JPEG name | [Upload a supported RAW](shop-architecture.md#raw-originals-with-jpeg-filenames) under a `.jpg` or `.jpeg` name. Compare the file format, dimensions and download size shown in Admin and on the buyer’s page with the RAW original. Verify the private download has the recognised extension, for example `.arw`, and matches the original byte for byte. Check an ordinary JPEG still downloads as `.jpg`. |
| Declined card and abandoned Checkout | Use `4000 0000 0000 0002` for a decline. Separately, return from Checkout before paying. Both attempts stay unpaid, with no purchase email or entitlement. An abandoned Stripe session can stay open until expiry. |
| Additional card authentication | Use `4000 0025 0000 3155` and complete Stripe’s sandbox challenge. The verified paid session grants access once. |
| Duplicate and delayed events | Use Stripe’s resend tools on an existing staging sandbox completion event and compare the order and email counts. Locally, stop the listener while the worker is running and pay for a new test order. Allow about two minutes and the next worker check for fulfilment, then restart the listener. |
| Pending order and manual check | Leave a checkout open for another test order. Open **Orders** and follow the [payment checks](#check-a-payment). Confirm the open checkout provides no download. Complete it on Stripe, or leave it unpaid and confirm it closes after expiry. |

For an exact comparison, use `cmp -s "path-to-original" "path-to-download"` with the two paths on your machine. Exit status zero means the bytes match. The disposable integration suite tests purchase-link and download expiry without waiting or editing existing orders. For a new download after the resume window, choose **Download original** again from purchase access or **My purchases**. Record the sandbox, release, order reference and result without copying credentials or private links into the record.

### Check a payment

Run the current migrations and keep the worker running with the same sandbox API key as the web app. Its log should show `Stripe sandbox payment recovery running.` The worker gives the webhook two minutes, then checks due orders about every 30 seconds. It schedules open sessions and temporary failures again after five minutes, and completed sessions with payment unconfirmed after 15 minutes.

In **Orders → Needs attention**, use **Check payment** for an unresolved order with a saved session. If the order has no saved session, locate its matching checkout in the same Stripe sandbox by order reference. Use **Verify Stripe session** and the `cs_test_…` ID. Allow the next worker check, then reload. A mismatch leaves the order unresolved. A verified paid session can still fulfil a late payment or recover an order whose earlier request did not save the session. See [payment recovery and fulfilment](shop-architecture.md#checkout-payment-and-fulfilment).

### Verify download resumption

On a paid test order, start an original download, interrupt it, then choose **Resume** in the browser if offered. Compare the finished file to the original. The initial file link has five minutes to start the transfer, and a successful start gives it a fixed one-hour resume window. Integration tests request and reassemble byte ranges from a disposable file. [HTTP range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests)

### Reset uploaded test photos

This is a disposable-catalogue tool. Apply the current migrations first. On your Mac with PostgreSQL running, preview the reset with `npm run photos:reset:test -- --local`. In the Render staging web service Shell, use `npm run photos:reset:test -- --staging`.

Append `--apply` to the matching command only when you intend to retire the selected catalogue's uploaded test photos, including drafts. This permanently removes their originals and previews and ends repeat downloads for them. It keeps the associated test orders and receipts. The reset stops if any targeted photo has an unresolved test checkout. If a reset is interrupted, use `--resume` in place of `--apply` to finish only the previously retired files. Check the [S3 deletion permissions](object-storage.md#permanent-deletion-of-unsold-photos) before removing cloud objects. For day-to-day removal from the gallery, use **Unpublish photo**, which preserves existing buyers’ downloads.

## Email delivery and retries

The default local transport writes message text and purchase PDFs under `.local-data/mail/`. The text includes a UTC `Date` header. A purchase email records the purchase confirmation time and attaches the PDF for that recorded order. The worker sends queued messages and retries temporary delivery failures. Messages remain in PostgreSQL when the worker stops. Restart `npm run mail:worker` to continue or run `npm run mail:flush` for one batch. Viewing the outbox does not send mail. See the [Admin outbox instructions](timurs-admin-guide.md#check-the-email-outbox) for retrying messages and dismissing handled warnings.

To test delivery to a real inbox on your Mac, set `MAIL_TRANSPORT=resend`, `RESEND_API_KEY` and `MAIL_TEST_RECIPIENT` in `.env.local`. With `MAIL_FROM` unset, the built-in sender `onboarding@resend.dev` sends to the address associated with the Resend account. Restart the app and worker, request a new email for that address, then make a new purchase and check the PDF in the inbox. Use `MAIL_TRANSPORT=local` and restart both processes to return to local-only delivery. Transport and sender are recorded when a message is queued, so changing the settings affects new messages. [Resend test sender rules](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)

### Check the worker

Under **Admin → Email outbox → Worker status**, check **Email delivery**, **Payment recovery**, and the last check times. Select **Refresh delivery status** to see recent results. **Active** means a worker has checked recently. Also check warnings for overdue purchase mail and payment checks. If the worker has stopped, check its logs, verify that it and the web service use the same database, and confirm the migrations ran. Payment recovery additionally needs the current sandbox API key on the worker. A local worker can process email without a Stripe key. Use **Orders → Needs attention** to identify an affected payment. [Worker timing and status](shop-architecture.md#delivery-receipts-and-worker-health) · [Render background workers](https://render.com/docs/background-workers)

## Private staging

Staging is an HTTPS rehearsal site gated by a shared password. The browser asks for username `staging` and the staging password. Each administrator then signs in separately with their own authorised address. Use separate test resources for PostgreSQL, S3 and Stripe.

### Set up Render, Stripe and Resend

1. Create a **Web Service**, a **Background Worker** and a **Postgres** database. Use Node.js 24. Provide Perl and the same version of Python 3.11 or newer at build time and runtime on the web service. Build it with `npm ci && npm run raw:setup && npm run build` and start it with `npm run start:staging`. Install the worker's dependencies with `npm ci` and start it with `npm run mail:worker`. Apply `npm run db:migrate:staging` before starting the updated services, using the web service’s **Pre-Deploy Command** if your plan supports it. [Render deploy commands](https://render.com/docs/deploys) · [RAW setup](object-storage.md#install-the-raw-preview-renderer)
2. Use the settings in the table below. All requests must use the exact hostname in `APP_URL`, including Stripe's webhook destination. A custom domain goes in Render's **Custom Domains** as a hostname alone, and then in `APP_URL` as the full HTTPS origin. Configure and verify its DNS and certificate through Render. Configure [S3 direct uploads](object-storage.md#enable-direct-photo-uploads-on-amazon-s3) for the same origin. [Render custom domains](https://render.com/docs/custom-domains)
3. In the Stripe sandbox, add an HTTPS snapshot event destination at that origin plus `/api/stripe/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Save its signing secret to the web service before redeploying. Stripe can call this route without the staging browser password. [Stripe webhook setup](https://docs.stripe.com/webhooks)
4. Add each intended administrator from the web service Shell, for example `npm run admin:add:staging -- admin@example.com`. Give that address access to an approved inbox for receiving the link. The Resend recipient setting controls delivery, and the administrator allowlist controls sign-in. Confirm both. If a change to the database URL gives `relation "administrators" does not exist`, check the target database and run its migrations before retrying.

| Private setting | How to configure it |
| --- | --- |
| `STAGING_MODE=1`, `APP_URL`, `STAGING_ACCESS_PASSWORD` | Use the same HTTPS origin on the web service and worker. Generate the shared staging password using `openssl rand -hex 32`. Enter the resulting 64 lowercase hex characters directly in secret settings. |
| `DATABASE_URL`, optional `DATABASE_CA_CERT` | Point both services to the same staging database. Use its verified hostname and trusted TLS certificate. If the selected endpoint uses a private CA, provide the CA certificate as PEM. The migration command needs these same settings. |
| `PHOTO_STORAGE=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Configure the web service using the [storage runbook](object-storage.md). Leave `S3_ENDPOINT` unset for Amazon S3. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Use the same sandbox API key on the web and worker. The signing secret for this destination goes on the web service. |
| `MAIL_TRANSPORT=resend`, `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_TEST_RECIPIENTS` | Configure mail consistently on both services. The comma-separated list of approved inboxes takes precedence over `MAIL_TEST_RECIPIENT`. Use a verified sender domain for multiple inboxes. The built-in sender is limited to the inbox associated with the Resend account. |

For a verified Resend sender, add a sending subdomain in **Domains**, then copy the records Resend provides into the authoritative DNS zone. For a sender-only subdomain, keep receiving off and keep open and click tracking off for private links. Existing support inboxes and their domain records are managed at the mailbox provider. After verification, configure `MAIL_FROM` on both services with a sender on that subdomain. Trigger a new email to each approved inbox. Other addresses do not receive internet email from the test shop. The shared outbox lets you preview disposable customer messages ending in `.invalid`. Approved real recipients open private links in their own inboxes. [Resend sending domains](https://resend.com/docs/dashboard/domains/introduction)

If you use another host, preserve HTTPS, the canonical Host and verifiable database TLS. For uploads through the web service, allow the 52 MiB proxy buffer and 51 MiB server action body, including fields and multipart overhead. With Amazon S3 direct uploads, the browser sends the image to S3 and the app receives the form details. Keep edge logs private and confirm that they mask private URLs and credentials.

### Rehearse the launch security controls

Deploy the web service and worker with the current migrations. On the web service, configure `ADMIN_MFA_ENCRYPTION_KEY` with a separate secret generated using `openssl rand -hex 32`. In its private Shell, with each administrator present, run:

```sh
npm run admin:mfa -- --staging their-email@example.com
```

Enter the displayed setup key into that administrator's authenticator as a time-based entry, then enter its six-digit code in the Shell. Keep the setup key with the administrator. When both have enrolled, set `ADMIN_MFA_REQUIRED=1` on the web service and deploy it. Test a fresh email link and authenticator code. If an administrator changes or loses their device, an authorised operator can repeat enrolment after verifying their identity. Enrolment revokes that administrator's earlier links and sessions. [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)

Only after confirming that permitted requests enter through Render's trusted ingress, set `TRUST_RENDER_CLIENT_IP=1` and a separate `ACCESS_RATE_LIMIT_KEY` from `openssl rand -hex 32` on the web service if using per-source throttling. The app uses a keyed fingerprint of the visitor address in `CF-Connecting-IP`. The next request or worker maintenance clears expired counters. [Request limits](shop-architecture.md#identities-and-original-downloads) · [Cloudflare visitor IP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/#visitor-ip-headers)

Find `admin_action` entries in the web service logs. Confirm the host also redacts private paths and headers. Once retention is agreed, `REDACT_EXPIRED_MAIL_LINKS=1` on the worker enables cleanup of expired links in eligible outbox bodies while keeping delivery records and receipt PDFs. [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)

### Verify on the host

From the staging web service Shell, run `npm run staging:check:http`. It reads the staging origin, access password and endpoint signing secret from the environment. It checks the password gate, security headers, administrator boundary, same-origin protection and signature validation using an event the shop ignores. It creates no order.

Then confirm both services run the intended commit and share the staging database and sandbox. Complete the [sandbox purchase checks](#verify-a-sandbox-purchase) and the [bucket verification](object-storage.md#verify-before-relying-on-the-bucket). Confirm the worker continues processing while your Mac is offline. Use the [handover rehearsal](production-handover-and-launch.md#6-rehearse-with-timurs-before-cutover) for the in-person walkthrough.

## Automated verification

With the locked dependencies and PostgreSQL tools installed, run the package checks from the project directory.

```sh
npm test
npm run test:integration
npm run test:uploads:http
npm run build
npm run typecheck
```

For browser and sensor-only RAW checks, install the test browser and renderer first.

```sh
npx playwright install --only-shell chromium
npm run test:browser
npm run raw:setup
npm run test:raw-preview
```

Integration, browser and upload checks start disposable PostgreSQL and web processes with their own settings, files and credentials. They preserve the working catalogue and lead photo. The HTTP upload checks exercise multipart parsing at 9, 21 and 50 MiB, a file one byte over 50 MiB, and the 51 MiB action-body limit. Stripe and S3 integrations use simulated transports during automated tests. An actual hosted sandbox purchase and real AWS checks establish the provider configuration independently. [Shop checks workflow](../.github/workflows/checks.yml)

To check an existing local filesystem catalogue manually, run `node scripts/check-local-http.mjs` after uploading a disposable photo titled exactly `TEST UPLOAD — sample illustration`. It checks every matching upload, including titles that repeat and photos on later gallery pages. Published matches must be stored locally for the comparison. The optional base URL argument `http://127.0.0.1:3001` adds checks against a plain production build started on that port. It expects the disabled Admin route and draft previews to return 404 there. The draft detail assertion also checks the rendered content for streamed responses.

## Sandbox verification — 6 December 2026

Michael’s **Timurs shop development** sandbox and the local app were verified with a labelled disposable illustration.

- Seven hosted test payments covered both licences in GBP, EUR and USD, plus a successful test 3-D Secure challenge. The recorded amounts and currencies matched. Stripe CLI delivered completion events locally with HTTP 200. Seven paid orders produced seven purchase emails.
- A declined card and an abandoned checkout stayed unpaid, with no email or access. The open test sessions were expired after the checks.
- A concurrent local replay of a genuine sandbox event produced no extra email. The app rejected a changed body with the original signature. This exercised local replay.
- The downloaded bytes matched the original, including after unpublishing. Guest recovery worked without registering. Verifying the matching email later exposed all seven purchases. A second verified account could neither see nor download them, and signing out revoked the session.
- The automated pass at that time covered 26 unit tests, 10 integration tests, the build, TypeScript and local HTTP checks.

The disposable shop records and files were removed after verification. The test payments remain in Stripe's sandbox. See [later review and hosted observations](shop-architecture.md#verification-and-production-work).
