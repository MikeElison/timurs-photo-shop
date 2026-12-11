# Timurs’s photography shop

A Next.js and TypeScript photography shop backed by PostgreSQL. The shop runs locally and on password-protected Render staging with Stripe test payments, purchase emails and PDF receipts, and secure downloads. Guests can buy without registering. Optional verified accounts show earlier purchases made using the matching email address.

See **[Current shop guide](docs/current-functionality.md)** for what Timurs and buyers can do today and what needs to be agreed before launch.

See **[Local sign-in and test purchases](docs/test-purchases.md)** for first sign-in, Stripe setup, and [email delivery and retries](docs/test-purchases.md#email-delivery-and-retries).

See **[Private staging](docs/test-purchases.md#private-staging)** for running the production build on a password-protected HTTPS test site with its own PostgreSQL database, S3 bucket, and email worker.

For Stripe sandbox setup, save the test API key privately in `.env.local`, then keep `npm run stripe:listen` running in a separate terminal. It uses the same sandbox key as the app and saves the webhook signing secret privately. `npm run stripe:check` checks local configuration without printing credentials; add `-- --online` for a read-only API-key check. Automated tests use an isolated Stripe transport; a real sandbox Checkout/webhook journey is also required for each new sandbox. See the linked guide for setup, the six currency/licence scenarios, and switching to Timurs's sandbox later.

See **[Customer accounts and guest access](docs/customer-accounts.md)** for registration, purchase history, linking earlier guest purchases after email verification, and requesting fresh access emails without registering.

See **[Private object storage](docs/object-storage.md)** for Amazon S3 development setup and verification. New uploads can use a private bucket; each photo retains its recorded backend, so existing local files continue to work. No existing files are moved automatically. The cloud integration is locally tested; actual AWS verification requires bucket credentials.

## Run on your Mac

Node.js and PostgreSQL tools (`initdb`, `pg_ctl`) must be on PATH. From this project folder:

```sh
npm install
cp .env.example .env.local
npm run db:start
npm run dev
```

Copy `.env.example` only on first setup; preserve an existing `.env.local`. On this Mac, it has already been created. Open http://127.0.0.1:3000, then choose **Admin** or visit `/admin`.

`db:start` initializes a separate project database, starts it if needed, and applies the schema migration once. It uses a private Unix socket with no TCP listener. It does not modify other PostgreSQL databases. Running it again preserves your uploads and catalogue. The dev server binds to your computer only.

For administrator sign-in, customer email links and purchase receipts, run `npm run mail:worker` in a second terminal. It reads the queue and saves private email files by default.

Stop Next.js and the email worker with Ctrl+C in their respective terminals. Stop the project database with:

```sh
npm run db:stop
```

Start it again with `npm run db:start`. Stopping either server preserves data.

## Add and publish a photo

1. Open **Admin**, sign in, then choose **Add a new photo** from the header menu.
2. Choose a JPEG or PNG (up to 50 MiB and 50 megapixels). Amazon S3 also supports direct RAW uploads up to 250 MiB. Images too small or narrow for a readable watermark are rejected. Enter a title, collection, and description. [Photo storage and RAW renderer setup](docs/object-storage.md)
3. Enter the personal and commercial GBP prices. Choose **Suggest EUR/USD from GBP** to fetch dated reference rates and suggest amounts rounded to the nearest 0.50 (minimum 0.50). While that editor is open, further GBP edits update linked suggestions automatically. Editing a EUR/USD amount makes it a manual override, preserved during rate refreshes; **Use suggestion** links that field again. Existing saved prices are never recalculated just by opening the page. Suggestions must be reviewed and saved explicitly. Amounts accept a decimal point and at most two decimal places; defaults are illustrative.

Rates come from [Frankfurter](https://frankfurter.dev/) and are cached for up to an hour. Requests specify today's UTC date rather than the provider's unbounded latest feed, which can already be dated tomorrow near a day boundary. Only currency codes and the requested date are sent to the service, never photos or their prices. The source date and rates are shown while editing; future-dated rates, rates older than seven days, malformed responses, and network failures leave all prices unchanged. You can always enter prices manually. Saving stores explicit integer prices, so future rate changes do not change them. On a new visit, they appear as entered prices; choose suggestions only when you want to recalculate them. Rate metadata and per-field override markers are not stored; the final amounts are.
4. Choose **Upload and save draft**. The shop returns you to **Your collection**, where you can inspect the draft’s watermarked preview under **Uploaded photos**. If the response is interrupted, retry with the same photo and details in that upload form to recover the same draft.
5. Choose **Edit**, set **Visibility** to **Published**, and choose **Save changes**. The shop checks the original and previews before publishing, then returns to your previous collection view. Open the gallery to see the photo. If another tab saved a newer revision, copy any edits you want to keep and choose **Reload photo editor** before editing again.
6. Edit its text/prices or return it to **Draft** with the same form. Drafts are omitted from the gallery and public details pages.

A labelled test illustration has been left as a draft on this Mac. It is not photography by Timurs. The original three sample illustrations remain clearly labelled in the gallery. Licence descriptions remain TEST placeholders. Test purchasing becomes available on published uploads only after configuring Stripe test keys and the webhook listener.

## Storage and local access

- PostgreSQL holds photo metadata, prices, and publication state.
- `.local-data/photos/<id>/original` contains the exact uploaded original, outside `public/`.
- The generated preview is a JPEG with a maximum dimension of 1600 pixels, embedded repeating watermark, and no original EXIF metadata. New uploads also produce smaller watermarked variants for narrow screens. Existing uploads keep serving their saved preview. The resized preview must retain at least 180 pixels on its shortest side and 360 on its longest, so its watermark stays readable. Previews have a dedicated HTTP handler; originals require a paid-order entitlement and an expiring download token.
- `.local-data/`, `.env.local`, dependencies, and generated build files are ignored by Git. **Your GitHub push does not back up uploaded photos or the local database.** Retain your source photos separately. A managed storage/database backup plan comes before launch.
- Administration works only after an allowlisted administrator signs in, in development with `LOCAL_CATALOG=1` and the configured loopback origin. Mutations require a matching Origin. See the sign-in guide above. Every mutation and draft preview rechecks the session; signed-out visitors cannot manage the catalogue.
- Local filesystem storage remains the default. Set up private S3-compatible storage using the guide above for new uploads. Existing local originals must be migrated and verified before deployment; do not deploy this local database/filesystem setup.

Without `LOCAL_CATALOG=1`, the original sample gallery still works. If the local database is stopped, the gallery shows a clear notice and sample artwork, and administration shows startup instructions.

## Verify

```sh
npm test
npm run test:integration
npm run build
npm run typecheck
```

The tests cover exact price parsing, missing currency prices, field lengths, file identifiers, rejected image formats/dimensions, watermarking, preview resizing, metadata removal, original preservation, duplicate-ID safety, failed-write cleanup, readable watermark dimensions, and the exact 50 MiB file-size boundary.

The integration and upload checks each start their own temporary PostgreSQL database and development server, then clean up. Keep PostgreSQL command-line tools on your PATH. The checks use simulated services and their own settings.

The browser regressions use the same temporary setup. Install headless Chromium once with `npx playwright install --only-shell chromium`, then run `npm run test:browser`.

GitHub Actions runs the verification on pushes and pull requests. Open **Actions → Shop checks** in the repository and select a run to see each command's result. The workflow checks the code independently of Render deployment and uses no shop credentials. [Workflow](.github/workflows/checks.yml)

To check upload limits on their own, run:

```sh
npm run test:uploads:http
```

This regression check sends deliberately invalid requests without saving photos. It verifies complete multipart parsing at 9, 21, and 50 MiB, rejection of a file one byte above 50 MiB, and enforcement of the 51 MiB action-body limit. The proxy buffers up to 52 MiB so it does not truncate valid action requests first. Direct S3 uploads send only form details to the server action.

Manual checks: upload → draft → publish → open details → change currency/licence → edit prices → return to draft. Refresh to check persistence. Try an invalid file and a price such as `-1` or `12.345`. Check narrow layouts and keyboard navigation. Sample artwork must stay unpurchasable. Uploaded photos require configured Stripe test credentials.

A developer HTTP smoke check is available after uploading an illustration titled exactly `TEST UPLOAD — sample illustration` through administration:

```sh
node scripts/check-local-http.mjs
```

It checks every upload with that exact title, so duplicate test titles are allowed. It checks gallery/detail visibility, preview response headers, original URL protection, and non-local Host rejection. It also accepts a base URL argument for checking a production-mode server on port 3001, where administration and draft previews must return 404. Next.js can render not-found page content with HTTP 200 after streaming begins; the draft detail check also verifies that the actual photo content is absent.

## How the code fits together

- `app/page.tsx`, `app/photos/[slug]/page.tsx`: server-rendered gallery and details. The slug is similar to a Spring MVC path variable.
- `app/admin/`, `components/PhotoForm.tsx`: administration and form feedback, with server-side upload/update actions.
- `lib/catalog.ts`, `lib/db.ts`: catalogue queries and a small PostgreSQL connection pool. All input values use query parameters.
- `db/migrations/`: versioned database schema. No ORM is needed for this small initial schema.
- `lib/photo-storage.ts`: private filesystem storage and image processing.
- `app/previews/[id]/route.ts`: serves generated previews only, rechecking publication status on each request.
- `lib/admin-access.ts`, `proxy.ts`: local administration checks at the request and action boundaries.
- `components/LicencePicker.tsx`: browser-side currency/licence state; prices are integer pence/cents rather than floating-point currency calculations.
- `scripts/db.mjs`: isolated local database lifecycle and migration setup.
- `docs/requirements.md`: agreed product scope and deferred decisions.

The application needs the database at request time; builds do not require it. No external font or image service is required.

## Local review — 3 December 2026

The gallery now pages through 24 uploaded photos at a time, with labelled sample
illustrations on the last page. Administration lists ten photos per page and
opens their editors individually. Customer history and administrator orders show 20 orders per page. The
private test outbox shows 25 messages per page. Previous/Next links keep older
items accessible. Migration 004 adds indexes for these ordered queries. Run
`npm run db:start` after pulling the changes to apply it without losing data.

Off-screen previews use lazy loading. Preview handlers still recheck publication
and administrator access on every request; they are not put in a shared image
cache that could keep serving a photo after it returns to draft. Photo metadata
and detail rendering share their lookup within a single render only. Prices,
private histories, and sessions are not cached across customers.

A verified paid Stripe test session can recover an order after an uncertain
Checkout-creation response, including when its session ID could not be saved.
The order reference, amount, currency, and session binding are validated before
granting access; concurrent/repeated notifications still enqueue one email.
See the recovery regression in `tests/integration/journey.test.ts`.

Keyboard focus is visible on smaller buttons and expandable controls, there is
a Skip to content link, and expired purchase links lead to purchase-access
recovery instead of a photo-not-found message. Checkout selection controls stay
fixed while opening Stripe, and its browser request has a timeout. Unexpected
page errors have a retry screen. Email countdown timers stop after reaching zero.

Integration files run serially inside one disposable database and outbox. The
runner removes them after the suite. The manual HTTP smoke check locates each labelled test upload on its actual
gallery page, including when that page is no longer the first one.

This review covers the local prototype. External Stripe Checkout/webhook testing
still requires a configured sandbox. Test inbox delivery, production HTTPS and cookie configuration, monitoring and backup restoration need verification before launch. Timurs's decisions about
public metadata, final licences, markets and tax remain separate launch work.
