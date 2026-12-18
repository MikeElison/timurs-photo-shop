# Timurs Photography technical architecture and functionality

Timurs Photography is designed to sell downloads of individual photographs under Personal or Commercial licences. The repository implements the purchase and delivery journey in local development and private staging with Stripe sandbox payments. Production commerce needs its own runtime, policies and operational checks. This guide describes the code in this revision. Use [Timurs’s Admin guide](timurs-admin-guide.md) for everyday shop tasks and the [handover and go-live checklist](production-handover-and-launch.md) for the move into Timurs’s accounts.

The agreed scope is a UK seller’s shop that is simple for Timurs to run, with modest operating costs, explicit GBP, EUR and USD prices, and high-resolution originals kept private. On 2 November 2026, Timurs confirmed guest checkout and optional private email-verified accounts. A verified account can retrieve earlier purchases made with that email. Guests can renew access by email. Both buyers receive the same receipt, purchased licence and download rights.

## System map

```mermaid
flowchart LR
    Admin["Administrator browser"] -->|"Admin pages and form actions"| Web["Render web service · Next.js"]
    Buyer["Shopper browser"] -->|"Shop, account and downloads"| Web
    DNS["Domain registrar and DNS"] -->|"Shop hostname"| Web
    Repo["GitHub repository"] -->|"Selected revision"| Web
    Repo -->|"Selected revision"| Worker["Render background worker"]
    Repo --> CI["GitHub Actions"]
    Web <-->|"Catalogue, orders, identities and queue"| PG["PostgreSQL"]
    Worker <-->|"Queue, payment recovery and health"| PG
    Admin -->|"Signed upload to temporary key"| Storage["Private Amazon S3"]
    Web <-->|"Read, copy, preview and stream originals"| Storage
    Buyer -->|"Hosted Checkout"| Stripe["Stripe sandbox"]
    Stripe -->|"Signed webhook"| Web
    Web -->|"Create and verify Checkout"| Stripe
    Worker -->|"Verify unresolved payments"| Stripe
    Worker -->|"Send approved test email"| Resend["Resend"]
    DNS -->|"Sender verification records"| Resend
    Resend -->|"Receipt and access links"| Inbox["Approved test inboxes"]
    Web -->|"Reference rates on request"| FX["Frankfurter"]
```

| Component | What it does and what it holds |
| --- | --- |
| Next.js web app | React and TypeScript storefront, admin UI, server actions, authentication and commerce endpoints. Most pages and handlers use `app/`. The original download handler uses the Node Pages API via a rewrite so it can stream bytes. The lockfile resolves Next.js 16.5.0 and React 19.3.1 at this revision. |
| GitHub and GitHub Actions | Version the application, SQL migrations and build instructions. **Shop checks** runs on pushes and pull requests. **Dependency advisories** runs weekly and on demand. |
| Render web service | Builds and runs the staging site. It processes new uploads and handles the Stripe webhook. It also serves previews and authorized downloads using each photo’s recorded storage location. |
| Render background worker | Runs a separate process from the same repository. It sends queued mail, rechecks unsettled Stripe attempts, and records progress in PostgreSQL for Admin. |
| PostgreSQL | Stores catalogue and publication data, price and licence snapshots, payment state, buyer and admin identities, link hashes and sessions, queued messages, receipt PDFs and worker health. The app uses parameterized SQL through `pg` and a pool capped at five connections per process. |
| Private Amazon S3 | Holds originals, watermarked preview JPEGs and temporary direct uploads. The database stores the bucket and key prefix for each photo. The configured bucket also sets the boundary for staging reads and writes. |
| Stripe | Hosts card entry and Checkout, owns session and payment records, and notifies the app via signed events. The app sends the order reference, selected amount and currency, item text and purchase email. Stripe’s verified payment records drive fulfilment. |
| Resend | Delivers queued test messages to approved real inboxes under the configured sender. The app keeps its own queuing and delivery-attempt records in PostgreSQL. Support replies need a monitored mailbox. |
| Domain registrar and DNS | Registrar access controls renewal and delegation. DNS points the shop hostname to Render and provides the records for authorizing the sending domain. Confirm the current registrar and DNS operator during handover. |
| Frankfurter | The price editor requests dated GBP reference rates for EUR and USD. Only the currency codes and date are sent. The shop saves explicit prices. |

Implementation references. [Dependencies](../package-lock.json) · [Scripts](../package.json) · [Web routing](../next.config.ts) · [Database pool](../lib/db-pool.ts) · [Worker](../scripts/mail-flush.ts) · [Rates](../lib/exchange-rates.ts)

If **Suggest EUR/USD from GBP** fails, check the web service logs for `Exchange-rate lookup failed.` The first request allows three seconds. A timeout, connection failure, HTTP 408 or 5xx response, or unusable data triggers one uncached two-second retry for the same date. Other 4xx responses, including rate limits, stop immediately. Both rates must be for the same date, no more than seven days old and never in the future. A failed lookup leaves the price fields unchanged. The log records only the failure categories or HTTP statuses.

## Runtime and trust boundaries

| Environment | How the shop operates |
| --- | --- |
| Local development | `LOCAL_CATALOG=1`, `npm run dev`, and a loopback HTTP `APP_URL`. `npm run db:start` manages a project-local PostgreSQL cluster under `.local-data` using a private Unix socket. Originals use `.local-data/photos` by default, with separate S3 development settings available. The worker writes test messages and receipt attachments under `.local-data/mail` by default. Use the separately configured Stripe CLI listener for an actual sandbox test. |
| Private staging | The hosted Next.js build runs with `STAGING_MODE=1`, an HTTPS `APP_URL` and a shared HTTP Basic staging password. Admin sign-in is a second, independent check. A verified hostname and TLS protect PostgreSQL connections. The worker and web service use the same database and Stripe sandbox, and AWS and Resend use staging configuration. The Stripe webhook has its own signature check so Stripe can call it independently of the browser password. |
| Production | Requires implementing and configuring an explicit live shop mode. The current commerce guards authorize local development or private staging. Stripe keys, sessions and webhook processing, email recipient rules, customer-facing copy, licence text and receipts are scoped to testing. |

The app checks the configured `Host`. Mutations require the expected `Origin` and administrator operations also recheck a valid admin session. Staging uses private response caching rules for app responses, `noindex`, HSTS, a nonce-based Content Security Policy, framing denial and protection against MIME sniffing. Development allows the script and style behavior Next.js requires for hot reload. Administrative and customer session cookies are HttpOnly and SameSite Strict, with Secure enabled on staging. Verify billing, ingress, certificates, AWS access policy and provider-side log redaction on the actual host. [Request proxy](../proxy.ts) · [Security checks](../lib/security.ts) · [Content policy](../lib/browser-security.ts) · [Staging settings](../scripts/staging-config.mjs) · [Staging startup checks](../scripts/staging-check.mjs)

### Databases and files belong together

- `photos` is the catalogue source of truth. Collections are text values on photos. Each photo has an ID, six explicit prices, a publication flag and revision, display and original specifications, visibility settings for descriptive metadata, and its storage location. The lead pin, previous publication date and last edit date are also stored on the photo. Sample illustrations come from the repository.
- `orders` snapshots the photo title and collection, licence kind and exact accepted terms, the normalized buyer email, currency, minor-unit amount and the attempt and Stripe session references. The photo ID connects a paid order to the currently recorded storage location. A verified closed unpaid order can retain its history without that link after permanent photo deletion.
- `customer_accounts` is keyed by normalized verified email. Past orders use that same email. Customer verification makes earlier eligible orders visible by matching that identity. Their buyer labels and licence snapshots remain part of the recorded transaction. Admin identities, login links and sessions use separate tables.
- `download_tokens` attaches a short-lived download to a paid order. `email_outbox` can attach the original purchase email and the generated PDF to its order. The order and queued purchase email are committed together.
- `raw_photo_uploads` tracks the temporary browser upload. Durable originals and previews reside in the recorded location. `deleted_photo_upload_attempts` prevents a retry of an earlier form from recreating a deleted draft. `worker_health` stores progress checks shared with the web service.

The migration runner applies numbered SQL files in order inside a transaction, holds a PostgreSQL advisory lock during schema updates and records each applied file in `migrations`. At this revision, `021` adds download resume and worker health. `022` to `024` add admin idle expiry, separate access request limits and authenticator state. Export and restore both the database and the matching photo files. A cross-account S3 move also requires verified copies and remapping photo storage locations. A repository push captures the code and schema. Local private data in `.local-data/` and settings in `.env.local` are ignored by Git. [Migrations](../db/migrations) · [Migration runner](../scripts/migrations.mjs) · [Private storage and handover](object-storage.md#existing-files-failures-and-handover)

## Catalogue and price behavior

The gallery presents published uploads, with up to 24 uploads per page and labelled sample illustrations appended on the last page. The lead slot uses the pinned published photo or the newest published upload by upload date. Unpublishing the pinned photo clears the pin. If catalogue reads fail, the gallery shows sample artwork and a database notice. The public details page uses a `photo-<id>` slug for uploads. Published previews travel through the app and are checked against publication status on every request, with shared caching disabled. Draft previews require an admin session. The first gallery photo is prioritized, later images load as needed, and narrower screens can receive smaller variants. The portrait lead stays within a reduced height on narrow screens so the caption and price appear sooner. The accessible image description can be set separately from the promotional copy. [Gallery](../app/page.tsx) · [Catalogue queries](../lib/catalog.ts) · [Preview route](../app/previews/%5Bid%5D/route.ts) · [Gallery styles](../app/storefront.css)

**Your collection** shows 10 uploads per page. Search matches titles or collection names without regard to case. **Status**, **Sort by** and **Order** filter and reorder the view. The lead takes precedence among the matching rows. Missing sort dates appear last and displayed dates use UK time. Saving returns the admin to the previous collection view where appropriate. Changing a listing checks the recorded revision, so a stale editor cannot overwrite a more recent edit. Publication also checks the original and expected preview files. A fresh publication records a new publication timestamp. [Catalogue administration](../app/admin/page.tsx) · [Catalogue actions](../app/admin/actions.ts) · [Revision test](../tests/integration/photo-revision.test.ts)

All six prices, one per combination of currency and licence, are integer minor units. In the test shop, the validation floors are 30p, €0.50 and US$0.50. Suggestions request a GBP reference quote for today’s UTC date to avoid a future-dated quote near a day boundary. The app caches quotes for up to an hour, rejects invalid, future or more than seven days old quotes, and rounds EUR and USD suggestions to the nearest 0.50 with a 0.50 minimum. After fetching a quote, changing a GBP amount updates the linked suggestions for that licence. Hand-entered EUR or USD amounts are preserved for that editing visit and can be relinked individually. Saving writes the six explicit prices. A future visit treats them as entered prices. The storefront leads with the GBP Personal price and offers both licences and all three currencies on purchasable photo pages. [Price editor](../components/PriceEditor.tsx) · [Price validation](../lib/catalog-validation.ts) · [Rate validation and rounding](../lib/pricing.ts)

The interface is in English. A **Skip to content** link and visible focus help keyboard users reach the collection and controls. While the buyer opens Stripe Checkout, the selection stays locked for that request, which has a timeout and a retry path. A page error offers a retry. [Shared layout](../app/layout.tsx) · [Checkout controls](../components/LicencePicker.tsx) · [Page recovery](../app/error.tsx)

## Upload and publication flow

```mermaid
flowchart LR
    Start["Admin selects an original and enters listing details"] --> Intent["Web creates a short-lived upload form for one S3 key"]
    Intent --> Browser["Browser uploads the file to raw-incoming"]
    Browser --> Prep["Web streams the original into a private temporary file"]
    Start -->|"Local JPEG or PNG form submission"| Verify
    Prep --> Verify["Validate bytes and read original details"]
    Verify --> Preview["Build the separate watermarked JPEG and smaller variants"]
    Verify --> Original["Preserve the exact original bytes"]
    Preview --> Draft["Save files and a draft catalogue row"]
    Original --> Draft
    Draft --> Publish["Admin reviews draft and publishes after asset checks"]
```

The local multipart path accepts single JPEG and PNG files up to 50 MiB and 50 megapixels. It allows up to 51 MiB for a form and up to 52 MiB in the proxy buffer so valid file uploads have room for form fields. With direct S3 uploads enabled, JPEG and PNG go through S3 with the same file limits, and supported RAW originals can be up to 250 MiB. Supported RAW extensions are ARW, CR2, CR3, DNG, NEF, NRW, ORF, PEF, RAF, RW2, SRW and IIQ. Successful preview creation still depends on the file’s actual contents and camera format. [Upload constraints](../lib/upload-limits.ts) · [Supported formats](../lib/photo-metadata.ts)

For a direct upload the signed S3 POST is scoped to one temporary private object and the declared size, and lasts 15 minutes. The database intent lasts one hour and binds the administrator, upload attempt, bucket, name and size. The app streams the temporary object to disk, verifies its length and uses its ETag to guard the copy of the original to `photos/<photo-id>/<upload-id>/original`. It writes separate preview files under the same prefix. The bucket needs browser CORS for the exact shop origin and expiry rules for abandoned `raw-incoming/` objects. The signed form grants temporary write access to its key. Public preview and original delivery use the app. [Direct upload](../lib/direct-photo-upload.ts) · [Private object storage](../lib/object-storage.ts) · [CORS and staging lifecycle setup](object-storage.md#enable-direct-photo-uploads-on-amazon-s3)

### RAW originals with JPEG filenames

1. The [upload form](../components/PhotoForm.tsx) accepts both `.jpg` and `.jpeg`, regardless of case. For a larger file with either ending, the browser checks up to 12 bytes for a possible RAW container before requesting the larger temporary allowance. The submit button waits for the current selection. A hint can affect only the signed upload limit.
2. The server checks the actual object length and signature independently. It processes ordinary JPEGs and PNGs with the usual limits. Automatic RAW recognition applies only to JPEG names on the direct S3 path. The local multipart form still requires JPEG or PNG. A contradictory PNG or explicit RAW extension is rejected when the contents identify a different format.
3. The server gives the temporary JPEG candidate no suffix so the name cannot bias ExifTool, particularly for ORF and RW2. It accepts a supported RAW identification or a recognised combination of sensor and camera-specific tags for certain TIFF-based files. A TIFF header or camera make alone is insufficient. Ambiguous files cannot become drafts. After identification, a private temporary link with the correct extension lets the preview reader interpret camera-specific directories. The database records the actual format. No file conversion or second upload is required.
4. **Your collection** confirms a recognised RAW on a fresh save. The list, editor and public specifications use the download extension, for example **NEF (.nef)**. Buyers receive `timurs-<order-reference>.<extension>` with the original bytes, including embedded metadata. JPEG downloads use `.jpg`. A JPEG ending on a RAW photo’s private **Original filename** is corrected for display, including on older entries. The original filename remains hidden unless the admin shares it. [RAW identification and specifications](../lib/raw-metadata.ts) · [Download response](../lib/download-response.ts)

### Original details and watermarked previews

ExifTool reads camera data from the original. For RAW files the shop keeps metadata directories separate, selects sensor or format-specific image dimensions and accounts for rotation. Bit depth and compression must be attributable to the original. Thumbnail measurements and embedded JPEG colour profiles can be misleading, so uncertain details are omitted. Size comes from the complete upload. Aspect ratio uses the recorded original dimensions. Only sample artwork displays preview dimensions. The shop does not reprocess older originals on deployment.

The shop tries a suitable embedded JPEG first, then falls back to the installed Python renderer using RawPy and Pillow. The fallback limits sensor input to 80 megapixels and has a 45-second process timeout. Sharp generates a watermarked JPEG with a longest edge of at most 1600 pixels and variants at 480 and 960 pixels where useful. The resized preview needs a short edge of at least 180 pixels and a long edge of at least 360. The watermark is part of the preview pixels and the preview excludes the original EXIF. A failed preview stops the save.

Camera and capture fields are initially hidden. An admin can amend the public-facing values, toggle fields individually and hide original specifications. Hiding the file format also hides its extension in the specifications. Review the original itself before uploading when disclosure matters. [Metadata extraction and RAW selection](../lib/read-photo-details.ts) · [Python renderer](../scripts/render-raw-preview.py) · [Preview generation](../lib/photo-storage.ts) · [Metadata display](../components/OriginalPhotoDetails.tsx)

The client retains an attempt ID across refreshes. A fingerprint ties the image bytes to form details, and a matching retry returns the saved draft. Competing writes get distinct asset locations. After an ambiguous save, the app checks whether PostgreSQL committed before deciding which files to remove. The read-only `photos:report-untracked` tool compares recognized asset prefixes with database locations. An in-progress upload can appear in a report. [Draft upload recovery](../lib/photo-upload.ts) · [Untracked upload report](object-storage.md#report-untracked-uploads)

### Taking a photo off sale

- **Unpublish photo** returns it to draft and hides its detail page and preview from shoppers. New checkouts are blocked. Existing paid orders retain the right to download and an already-open valid Stripe session can still settle.
- **Delete this draft** is for an unsold draft with any earlier checkout resolved. The app checks order state under the same photo lock used by checkout and fulfilment, then retires the listing before removing its files. An unresolved attempt, including an uncertain Stripe creation outcome, blocks deletion. When AWS versioning is in use, the app plans exact-object and version cleanup for that photo. Storage errors can leave a pending deletion with **Incomplete photo deletions** as the retry path.
- The maintainer’s separate **test photo reset** can retire sold test originals. It checks for unresolved checkouts and retains order and receipt records. A later verified settlement on a retired test photo receives an accurate receipt explaining the missing download. Use normal unpublishing when paid buyers still need the original.

[Deletion checks](../lib/photo-deletion.ts) · [Versioned deletion tests](../tests/integration/photo-deletion.test.ts) · [Test retirement](test-purchases.md#reset-uploaded-test-photos)

## Checkout, payment and fulfilment

```mermaid
sequenceDiagram
    participant Buyer as Shopper browser
    participant Web as Next.js web service
    participant DB as PostgreSQL
    participant Stripe as Stripe sandbox
    participant Worker as Background worker
    Buyer->>Web: Choose currency and licence, accept terms, begin checkout
    Web->>DB: Validate listing, create or reuse attempt and snapshot order
    Web->>Stripe: Create or retrieve the bound Checkout Session
    Web-->>Buyer: Open hosted Checkout
    Buyer->>Stripe: Complete sandbox payment
    Stripe-->>Buyer: Return to the shop status page
    Stripe->>Web: Send signed completion event
    Web->>Stripe: Retrieve the session and verify payment facts
    Web->>DB: Mark paid, grant access and queue the purchase email in one transaction
    Worker->>DB: Claim the message and save the PDF receipt
    Worker-->>Buyer: Send via Resend for an approved test inbox
```

- The server rereads the published listing, verifies the expected amount and accepted licence version and checks the original is available. A signed-in buyer’s current verified session supplies the email. A guest can enter one for their receipt. A session or price change while the page is open prompts the buyer to reload and review. The release has test licence wording, card Checkout and explicit currency with Adaptive Pricing disabled for new attempt options.
- The client stores an opaque attempt ID by checkout selection. The attempt’s unique order and a Stripe idempotency key support retrying an ambiguous request without granting duplicate access. Browser storage and locking can coordinate supported tabs. A different browser can start a separate purchase. The app tracks definitive Stripe rejections separately from overlapping or uncertain responses. It requires a new attempt once reuse is unsafe or a terminal state is known.
- `/api/stripe/webhook` verifies the raw body signature, accepts the two configured sandbox Checkout completion event types and retrieves the actual session. The app compares the order reference, session binding, amount and currency and requires a paid test session. The return page polls status using an opaque attempt reference. The return page by itself grants neither the original nor receipt details.
- A single transaction locks the order, records the paid status, grants purchase access and inserts a deduplicated purchase message. A repeated or concurrent event converges to one paid transition. If the Stripe event is delayed, the worker can check the saved session. **Check payment** queues a check for an eligible unresolved order with a saved session. **Verify Stripe session** takes a candidate sandbox session ID for an unresolved order without a saved session. The worker applies the same matching rules before linking it. A verified expired and unpaid session can close the attempt, and a verified late payment takes precedence over an earlier checkout state.
- The paid transition assigns one buyer label. **New guest**, **Returning guest**, **New registered buyer** and **Returning registered buyer** reflect paid purchase history and whether an account was verified by the time payment was confirmed. Guest recovery verifies an email without registering it. The transaction serializes the transition per buyer email. A later registration leaves existing buyer labels as recorded.

[Checkout implementation](../lib/checkout-http.ts) · [Webhook](../lib/stripe-webhook-http.ts) · [Fulfilment](../lib/orders.ts) · [Payment recovery](../lib/payment-recovery.ts) · [Buyer classification migration](../db/migrations/020_checkout_rejections_and_buyer_labels.sql) · [Checkout fault and consistency tests](../tests/integration/stripe-http.test.ts)

**Orders** shows 20 records per page and exposes the recorded amount, currency, licence, timestamps and any checkout issue. Match an exact order reference or buyer email, select **Buyer type**, or open **Needs attention** to see orders with payment issues. **Download matching orders (CSV)** streams the matching result set across pages and escapes spreadsheet formula prefixes. The export includes buyer emails and is admin-only. [Orders UI](../app/admin/orders/page.tsx) · [Order filters](../lib/admin-orders.ts) · [CSV export](../app/admin/orders/export/route.ts)

## Identities and original downloads

```mermaid
flowchart LR
    Link["Purchase email link"] -->|"Read one paid order"| Grant["Issue a short-lived download link"]
    Recovery["Guest confirms a fresh recovery email"] --> History["Verified email unlocks paid order history"]
    Account["Customer verifies an optional account"] --> History
    History --> Grant
    Grant --> Check["Recheck token, paid order and photo availability"]
    Check -->|"Read recorded private original"| Bytes["Stream original or verified byte range"]
```

| Access | Current rules |
| --- | --- |
| Administrator sign-in | The admin email must be allowlisted. The link works once and expires in ten minutes. A session has an eight-hour maximum and expires after 30 minutes of inactivity. Real admin requests renew activity at most once per minute. Speculative page loads and passive outbox status checks are excluded. Sign-out revokes that session. The per-address request limit is five links in 15 minutes. |
| Administrator authenticator | The optional `ADMIN_MFA_REQUIRED=1` adds a six-digit, time-based code after the email link. Each administrator enrolls separately with the maintainer’s enrolment command. The app encrypts enrolment secrets with a separate AES-GCM key, rejects reused steps and limits failed attempts. Enabling the requirement means older unverified sessions need to sign in again. |
| Customer account | Optional. **Create an account (optional)** requests verification. If the email already has an account, the request sends that account’s sign-in link. Verification and sign-in links are single-use and last 30 minutes. The verified account session lasts eight hours. **My purchases** shows 20 paid orders per page and supports repeat downloads for that email, including eligible earlier guest purchases. |
| Guest purchase recovery | **Resend purchase access** asks for a fresh single-use email link that lasts 30 minutes. Confirming it makes a 30-minute guest session for the paid orders at that address. The request form uses a uniform response before confirmation. **End guest access** ends the session. |
| Purchase email | The initial link lasts 30 days and gives access to the recorded order. If it expires, a buyer can request guest recovery or verify an account for the same email. Admin and customer sign-in and new purchase emails put sensitive credentials in URL fragments and exchange them through same-origin POSTs. Keep older query-based links and the resulting file URLs private as well. |
| File download | **Download original** issues a five-minute link to start a transfer. Each stream or range request checks the hashed token, paid order and availability. The first successful GET opens a fixed one-hour resume window. A supported single byte range returns HTTP 206 and can use the original’s ETag to verify the same representation. HEAD reports information without extending the link. After the resume window a buyer with valid purchase access can generate a fresh file link. |

The shop matches addresses after trimming whitespace and converting to lowercase. It keeps dots and plus tags, and treats other addresses as separate identities. An account is created only after confirmation. Opening the link page checks its availability, and an explicit confirmation consumes it for its original purpose. Sign-in sends mail only for a registered address. Using a different browser can isolate sessions for testing, while the email identifies the same account and orders. **My purchases** shows the photo, licence, date and download. The private receipt and Admin order retain the amount paid. [Customer accounts](../lib/customers.ts) · [Confirmation page](../app/account/confirm/page.tsx)

Customer requests have a 30-second cooldown and five requests an hour per email across account and recovery purposes. Separate shop-wide budgets permit 60 account requests and 20 recovery requests an hour. An optional staging ingress setting adds per-source budgets of 20 account requests and ten recovery requests an hour, using a keyed hash of the visitor source. Enable it only after verifying the trusted request path. PostgreSQL enforces the limits for valid email addresses even if it finds no account or purchase. The response uses the same eligibility-neutral wording and provides `Retry-After` for throttled requests. The countdown shows the remaining wait and the buyer chooses when to resend. [Request limits](../lib/access-throttle.ts) · [Account email request](../app/account/request/route.ts) · [Resend control](../components/EmailRetry.tsx)

Administrative actions such as sign-in, photo updates, manual payment checks, CSV export and email retry generate structured `admin_action` messages in the web service log with action, time and a hashed actor. These entries omit link tokens and passwords. [Admin session](../lib/admin-access.ts) · [Authenticator](../lib/admin-mfa.ts) · [Audit logging](../lib/admin-audit.ts) · [Download entitlement](../lib/download-entitlement.ts) · [Streaming response](../lib/download-response.ts)

## Delivery, receipts and worker health

After payment, the worker claims a due message with a 90-second database lease, builds the PDF from the paid order and saves its exact bytes before sending. Retries use the stored message and attachment with a stable provider idempotency key. The PDF includes the order number, date, buyer email, title and collection when recorded, licence, amount and accepted terms. The renderer embeds fonts for the mixed-script titles covered in the automated receipt tests. A saved receipt reflects the paid order after subsequent catalogue edits. [Queue](../lib/queue-mail.ts) · [Message processing](../lib/outbox.ts) · [Receipt PDF](../lib/receipt-pdf.ts)

- At queue time the app records whether a message is local or goes through Resend. Real staging sends use the approved test inbox list, and multiple approved inboxes require a verified sender domain. A staging local message stays in PostgreSQL. **Private email outbox** can preview local customer messages to disposable `.invalid` addresses. Staging mails for real addresses and administrator login message bodies stay out of that shared view. Treat the database and its backups as sensitive because message bodies can contain active access links. **Accepted by email provider** records an acknowledgment from Resend. Check the destination inbox to confirm receipt.
- Temporary send failures retry after about 15 seconds, 45 seconds, two minutes and four minutes, subject to the provider’s retry timing and the lifetime of the link. Permanent failures, exhausted retries or expired links can raise **Email needs attention**. **Retry this email** requeues eligible failed messages. **Dismiss warning** clears the warning and keeps the history. The list has recipient search and 25 rows per page. The optional five-minute cleanup removes expired private URLs from eligible retained message bodies while keeping receipt PDFs and delivery history.
- The worker checks mail about every two seconds and Stripe about every 30 seconds while running. It tracks email delivery and payment recovery separately. **Worker status** has freshness thresholds of 90 seconds for email and three minutes for payments. The dashboard can flag overdue purchase mail after three minutes and overdue scheduled payment checks after five minutes even if the worker reports **Active**. The menu badge polls every 15 seconds while the page is visible. An external alert destination for an unattended shop needs to be configured for launch.

[Delivery methods](../lib/mail-transport.ts) · [Outbox visibility and status](../lib/mail-status.ts) · [Worker health](../lib/worker-health.ts) · [Worker schedule](../scripts/mail-flush.ts) · [Expired link cleanup](../lib/outbox-retention.ts) · [Outbox regressions](../tests/integration/mail-outbox.test.ts)

## Verification and production work

| Evidence | What it establishes |
| --- | --- |
| Repository and automated review at `6a23ad2` | The recorded local pass covered the build and TypeScript check, 44 unit tests, 46 integration tests, eight browser tests, five HTTP upload boundary checks and the sensor-only RAW renderer test. The integration runner uses a disposable database and application server. That review applied `022` to `024` over `021` with existing data and rehearsed a backup restore of a test order and matching original. |
| Actual Stripe sandbox with local app | The 6 December test notes record the six price and licence combinations, a successful test authentication challenge, declined and abandoned attempts, exact bytes and guest-to-account access. Those tests used a real Stripe sandbox with the local webhook listener. |
| Hosted staging observations | Earlier staging walkthroughs record actual hosted upload, publish, sandbox purchase, PDF delivery and earlier guest purchases appearing after account verification. On 13 December, Michael purchased and downloaded a DNG from the hosted staging shop and a byte comparison matched the uploaded original. The reported 85 MB ARW upload reached preview preparation. Its end-to-end completion and camera-specific preview route require a recorded result before treating them as verified. |
| Hosted settings to confirm | Confirm the exact deployed revision on both Render services, migrations `022`–`024`, current storage and DNS configuration, Resend sender and approved destinations, Stripe webhook deliveries, database plan and backup settings, authenticator and worker redaction flags, and redaction in the host’s request logs. An automated simulator establishes app behavior under its fixture conditions. Run the hosted checks against the actual accounts used for the handover. |

Use **GitHub → Actions → Shop checks** for the current revision’s build and test logs. It checks Node and TypeScript, covers PostgreSQL integrations and HTTP upload limits, installs the RAW renderer for its fallback test, and runs Chromium for the narrow layouts and UI behaviors. **Dependency advisories** runs `npm audit` and `pip-audit`. Check the staged revision and worker logs in Render. Use the protected staging smoke command and repeat a real sandbox checkout when the account, origin or service configuration changes. [Shop checks workflow](../.github/workflows/checks.yml) · [Dependency audit workflow](../.github/workflows/dependency-advisories.yml) · [Local sandbox evidence](test-purchases.md#sandbox-verification--6-december-2026) · [Hosted checks](test-purchases.md#verify-on-the-host)

Live launch needs a distinct production environment in Timurs’s accounts and a reviewed live payment, webhook, mail, receipt and access path. Confirm approved markets and pricing, licence and customer-facing policies, refund and dispute procedures and their effect on orders and download access, support mailboxes, data retention, delivery monitoring and a tested restoration of database plus assets. Check availability, access controls, signed uploads and byte-identical downloads on the new infrastructure before opening real sales. The [handover and go-live checklist](production-handover-and-launch.md) assigns owners and details the transition.
