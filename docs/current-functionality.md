# Timurs Photography — current shop guide

The shop runs on your Mac for development and on password-protected Render staging for remote testing. Payments use Stripe sandbox. Staging sends real test messages to one configured inbox. The shop interface is in English, with prices in GBP, EUR and USD.

## Run the collection

1. Open **Admin** and request a sign-in link using an approved administrator address. Open the email and confirm the sign-in. The link is single-use and valid for ten minutes.
2. Choose **Add a new photo**. Upload a JPEG or PNG up to 20 MiB and 50 megapixels. Enter a title, collection and description, and set separate Personal and Commercial prices in all three currencies. The app can suggest EUR and USD from GBP using a dated reference rate. Review the suggestions and save the amounts you want to charge.
3. After a successful upload, the draft appears in **Your collection**. Choose **Edit** and review its watermarked preview. Set **Visibility** to **Published**, then choose **Save changes** to return to the collection and make the photo available for test checkout.
4. Choose **Use as lead photo** on any published photo to keep it in the large slot on the home page. Without a pinned photo, the latest published upload by upload date takes that slot. If the pinned photo is unpublished, the gallery goes back to the automatic choice.
5. Choose **Unpublish photo** when you want to take a photo off the shop. It returns to draft, the public preview and detail page become unavailable, and shoppers cannot start a new checkout for it. Existing paid purchases still have download access. A Stripe checkout that was already open can still complete. To put the photo back, choose **Edit**, set **Visibility** to **Published** and save.

Find an upload in **Your collection** by title or collection. Changing **Status** applies the filter immediately. Look for **Lead photo** or **Automatic lead photo** beside the current lead. Choose **Edit** to update the photo, its accessible image description, or its prices.

**Sort by** offers upload date, publication date and last edited. Use **Order** to choose newest or oldest first. The lead photo comes first when it matches the filters, and photos with an unrecorded sort date come last. Dates use UK time. Republishing records a fresh publication date, and older photos show **Not recorded** for any date the shop has yet to capture.

The storefront uses watermarked images. The original file is held privately and delivered as uploaded. New uploads show known technical details such as original pixel dimensions, format, download size, aspect ratio and embedded colour profile. Earlier uploads show the specifications recorded for them. Illustrations labelled **Sample artwork** are for demonstrations and cannot be purchased.

## What the buyer does

1. The buyer opens a photo, selects currency and licence, reads and accepts the selected licence draft, then chooses **Buy licence**. The drafts describe proposed Personal and Commercial permissions for review.
2. A guest enters an email for their receipt and access link. A signed-in buyer uses the address already verified in their session. Stripe hosts the payment page and the shop checks the result server-side.
3. A confirmed test payment marks the order as paid and queues one purchase email with a PDF receipt and private purchase-access link. The order records the title, collection, currency, amount and the exact licence terms accepted at checkout.
4. Buyers can create a private account whenever they choose. After verifying the same email address, **My purchases** shows earlier guest purchases and lets them download again. **Resend purchase access** gives guests a fresh way to access their paid purchases by email.

In the test shop, the initial purchase-access email link lasts 30 days. Account verification and guest recovery links are single-use and last 30 minutes. Each eligible download creates a new five-minute link. Accounts and guest purchase history are private. [Customer accounts and guest access](customer-accounts.md)

## Handle an order or a delivery issue

- **Admin → Orders** shows the status, reference, buyer, price, photo, collection and licence. Search by the exact order reference or buyer email. Use **Needs attention** for exceptions. **Check payment** appears on unresolved orders with a saved Stripe checkout. It brings forward the worker’s next check. A verified payment can be recovered after a delayed Stripe notification. An expired unpaid checkout grants no download.
- **Admin → Email outbox** shows sign-in, verification, access and purchase messages. The worker retries temporary delivery failures. Use **Retry this email** when a failed message is eligible. **Dismiss warning** clears its warning while retaining the failure record. If a sign-in or verification link has expired, request a fresh link from the appropriate page. **Accepted by email provider** means Resend accepted the send request. Check the test inbox to confirm it arrived.
- The developer can reset uploaded **test** photos when preparing a fresh catalogue. That permanently removes the upload files and retires associated test downloads while preserving order and receipt records. The everyday shop control is **Unpublish photo**. [Test photo reset](test-purchases.md#reset-uploaded-test-photos)

## Where things are stored

- **PostgreSQL** holds the catalogue, prices, sessions, orders and email outbox.
- **Private S3 storage** holds uploaded files in staging. Local development can use the project’s private files or a configured development bucket. Render runs the web app and the background worker that checks unresolved payments and sends emails.
- **Stripe** handles sandbox payments. **Resend** delivers messages addressed to the configured staging test inbox. Other staging messages stay in the private outbox. Local development can write test emails and PDFs to files on the Mac.
- **GitHub** holds the code. The database and uploaded photos have their own storage and backup arrangements.

## Before launch

Timurs needs to approve the catalogue, actual prices, public photo metadata, launch markets and languages. Live sales also require his production accounts, approved licences and sale terms, digital-delivery consent, privacy arrangements, tax rules, refund and dispute procedures, and tested backups. Review ownership and support responsibilities together. [Meeting checklist](timurs-meeting-checklist.md)

For setup and verification, see the [local and staging test guide](test-purchases.md) and [private storage guide](object-storage.md).
