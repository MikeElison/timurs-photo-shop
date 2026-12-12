# Timurs Photography — current shop guide

Use the password-protected staging shop to practise running the collection and buying a photo. Payments use Stripe sandbox. The interface is in English, with prices in GBP, EUR and USD. For an in-person demonstration, use the [meeting walkthrough](timurs-demo-walkthrough.md).

## Run the collection

1. Open **Admin** and request a sign-in link using an approved administrator address. Open the email and confirm the sign-in. The link is single-use and valid for ten minutes.
2. Choose **Add a new photo** and select one original. JPEG and PNG files can be up to 50 MiB and 50 megapixels. With Amazon S3 set up for direct uploads, you can also select a supported camera RAW file up to 250 MiB. The shop makes the watermarked preview automatically from the embedded JPEG or the RAW sensor data. Enter a title, collection and description. Add a short accessible description of the image. Set separate Personal and Commercial prices in all three currencies. Review any EUR and USD suggestions before saving.
3. After a successful upload, the draft appears in **Your collection**. If the upload response is interrupted, use the same upload form and retry with the same image and details to recover the same draft.
4. Choose **Edit** and review the draft’s watermarked preview. Set **Visibility** to **Published** and choose **Save changes**. The shop checks that the original and its previews are available, then returns to your previous collection view. If you were filtering for drafts, switch to **Published** to find the photo. If a file check fails, the photo stays a draft.
5. Choose **Use as lead photo** on any published photo to keep it in the large slot on the home page. **Clear lead photo** restores the automatic choice, which is the most recently uploaded photo among those published. Unpublishing the pinned photo also restores the automatic choice.
6. Choose **Unpublish photo** when you want to take a photo off sale. It returns to draft and disappears from the gallery. The public photo page and preview become unavailable, and the shop stops offering new checkouts for it. Existing paid purchases retain access. A Stripe checkout that was already open can still complete. To put the photo back, choose **Edit**, set **Visibility** to **Published** and save.
7. To remove a photo that never sold, unpublish it if needed, choose **Edit → Delete this draft**, and confirm permanent deletion. This removes the listing, original and previews, including versions in S3. A sale or unresolved checkout blocks deletion. If storage fails after deletion starts, **Your collection → Incomplete photo deletions** lets you finish it.

Find an upload in **Your collection** by title or collection. Changing **Status** applies the filter immediately. Look for **Lead photo** or **Automatic lead photo** beside the current lead. Choose **Edit** to update the photo, its accessible image description, or its prices.

**Sort by** offers upload date, publication date and last edited. Use **Order** to choose newest or oldest first. The lead photo comes first when it matches the filters, and photos with an unrecorded sort date come last. Dates use UK time. Republishing records a fresh publication date, and older photos show **Not recorded** for any date the shop has yet to capture.

Open **Original file and camera details** in the photo editor. Known file specifications such as dimensions, format, download size, aspect ratio and embedded colour profile describe the original and can be hidden. The shop imports available capture details from new uploads. Edit those values or fill in missing ones, then choose which details to show buyers. All imported capture details start hidden. Earlier uploads retain their recorded specifications and you can add capture details manually.

The storefront shows watermarked previews. The original is kept private and delivered as uploaded, including its embedded information. Hiding something in the shop only removes it from the photo page. Prepare each original with the location and other details you want buyers to receive. Portraits fit their preview frame with the full image visible. Checkout is available for published uploads. The gallery also has illustrations labelled **Sample artwork** for demonstrations.

## What the buyer does

1. The buyer opens a photo, selects currency and licence, reads and accepts the selected licence draft, then chooses **Buy licence**. The drafts describe proposed Personal and Commercial permissions for review.
2. A guest enters an email for their receipt and access link. A signed-in buyer uses their verified address. If the sign-in changes while the photo page is open, the buyer reloads the page and reviews the email before continuing. Stripe hosts the payment page and the shop checks the result.
3. A confirmed test payment marks the order as paid and queues one purchase email with a PDF receipt and private purchase-access link. The order records the title, collection, currency, amount and the exact licence terms accepted at checkout. The PDF can show mixed-script titles and collections, including the Tibetan, Japanese, Han and Arabic examples tested.
4. Buyers can create a private account whenever they choose. After verifying the same email address, **My purchases** shows earlier guest purchases and lets them download again. **Resend purchase access** gives guests a fresh way to access their paid purchases by email.

In the test shop, the initial purchase-access email link lasts 30 days. Account verification and guest recovery links are single-use and last 30 minutes. A fresh file link gives the buyer five minutes to start the download. If it is interrupted, the buyer can resume from their browser’s downloads list for an hour after starting. Accounts and guest purchase history are private. [Customer accounts and guest access](customer-accounts.md)

## Handle an order or a delivery issue

- **Admin → Orders** shows the status, reference, buyer, price, photo, collection and licence. Search by the exact order reference or buyer email. Use **Needs attention** for exceptions. **Check payment** asks the worker to check a saved Stripe checkout sooner. If the checkout ID is missing and you have found the matching test session in Stripe, enter it under **Verify Stripe session**. The shop checks it before linking it or granting access. A verified payment can be recovered after a delayed notification.
- **Buyer type** on a paid order shows whether that email had a verified account when payment was confirmed and whether it had bought before. The four labels are **New guest**, **Returning guest**, **New registered buyer** and **Returning registered buyer**. Registering after a guest purchase leaves the earlier label in place. Use **Find orders** to apply the buyer filter and **Download matching orders (CSV)** to open the matching orders from all pages in Excel. The export contains buyer email addresses and is available only to admins.
- **Admin → Email outbox** shows sign-in, verification, access and purchase messages. Purchase emails show the recorded buyer type and link back to the order for the administrator. **Refresh delivery status** updates the list. The worker retries temporary failures. Choose **Retry this email** for eligible messages and **Dismiss warning** after dealing with an issue. Dismissing keeps the record and the reason. For an expired link, ask for a fresh one from the appropriate page. **Accepted by email provider** means Resend accepted the send request. Check the inbox for delivery.
- **Worker status** in the outbox shows the last check for email delivery and payment recovery. **Worker needs attention** in the Admin menu takes you to those details. If it appears, check which task needs attention and contact the person maintaining the shop. [Worker checks](test-purchases.md#check-the-worker)
- The developer can reset uploaded **test** photos when preparing a fresh catalogue. That permanently removes the upload files and retires associated test downloads while preserving order and receipt records. The everyday shop control is **Unpublish photo**. [Test photo reset](test-purchases.md#reset-uploaded-test-photos)

## Where staging email goes

Staging sends real email through Resend to the approved test inboxes. Each authorised administrator requests a sign-in link using their own email address and opens it from that inbox. The same address can also be used for customer sign-in and purchases. The outbox shows delivery status for these emails and keeps private links for real addresses out of the shared view. To practise first-time checkout and account creation using **Admin → Email outbox**, use a fresh disposable address ending in `.invalid`, such as `demo-buyer@example.invalid`. Administrator access and test email delivery are configured separately.

## How the services fit together

```mermaid
flowchart LR
    Browser["Timurs and shoppers"] -->|Open the shop| Web["Render web service<br/>Gallery, admin and order access"]
    Domain["Domain registrar and DNS"] -->|Point the shop address to Render| Web
    GitHub["GitHub<br/>Code and automated checks"] -->|Deploy shop code| Web
    GitHub -->|Deploy worker code| Worker["Render background worker"]
    Web <-->|Catalogue, accounts and orders| DB["Render PostgreSQL<br/>Shop records and email outbox"]
    Web <-->|Originals and watermarked previews| S3["Private Amazon S3 bucket"]
    Web -->|Opens payment page| Stripe["Stripe Checkout"]
    Browser -->|Completes payment| Stripe
    Stripe -->|Reports payment result| Web
    Worker <-->|Checks orders and picks up queued mail| DB
    Worker -->|Checks unresolved payments| Stripe
    Worker -->|Sends eligible messages and receipts| Resend["Resend"]
    Resend -->|Delivers to| Inbox["Recipient's email inbox"]
    Inbox -->|Shop link opens in the browser| Browser
    Web -->|Gets reference exchange rates on request| Rates["Frankfurter"]
```

- **Render hosts the shop.** The web service responds to visitors and administrators. The worker runs separately to check orders and send queued emails. PostgreSQL holds the shop’s records. The domain registrar manages the address people type to reach it.
- **Amazon S3 stores the photos privately.** The shop checks who can see a draft preview or download a paid original and serves the appropriate file. The purchase email links back to the shop.
- **Stripe takes payments and Resend delivers the shop’s emails.** Stripe is in test mode on staging. The shop records the order, and its worker sends the receipt and access instructions. Email delivery and the mailbox where messages arrive are separate services.
- **GitHub holds the code and checks changes.** The catalogue, orders and photos have their own backups. The development copy on Michael’s Mac can use its own database, files and test outbox.
- **Frankfurter supplies reference exchange rates** when Timurs asks for price suggestions. The shop charges the amounts saved in the catalogue.

## Before launch

Timurs needs to approve the catalogue, actual prices, public photo metadata, launch markets and languages. Live sales also require his production accounts, approved licences and sale terms, digital-delivery consent, privacy arrangements, tax rules, refund and dispute procedures, and tested backups. Review ownership and support responsibilities together. [Meeting checklist](timurs-meeting-checklist.md)

For setup and verification, see the [local and staging test guide](test-purchases.md) and [private storage guide](object-storage.md).
