# Demonstrating the shop to Timurs

Allow about 30 minutes. Use the private staging shop and tell Timurs at the start that Stripe is in test mode. The aim is to follow one photograph from upload through purchase, then show what happens when the photograph is taken off sale.

## Before the meeting

- [ ] Open staging in two separate browser profiles. In **Admin**, you will manage the shop. In **Customer**, you will enter the staging password but stay signed out of the shop until the account demonstration. Keep the inbox open in the Admin profile.
- [ ] Confirm that staging runs the current code, that administrator sign-in works, and that the email worker is running. Make one rehearsal sandbox purchase and verify its email, PDF and download. Keep that receipt handy in case the demo email is slow. Sign out of administration after rehearsing so you can demonstrate sign-in during the meeting.
- [ ] Bring two photographs Timurs has agreed to use for testing. Have a JPEG or PNG ready to upload on the call, within the app’s 20 MiB and 50-megapixel limits. Choose a unique title such as **TEST — Timurs meeting — Evening light** and a collection name such as **TEST — Landscapes**. Give the second photograph a different title so you can identify both in the gallery and Orders.
- [ ] Choose a fresh buyer address for demonstrating account creation. If your configured staging test inbox has no account in this shop, you can use that address and show real delivery. Otherwise use a fresh address such as `timurs-demo-YYYYMMDD@example.invalid` and open its messages through **Admin → Email outbox**. Use exactly the same address at checkout, during guest recovery, and when registering. A fresh browser profile alone does not make an address new to the shop.
- [ ] Keep the [current shop guide](current-functionality.md) and [meeting checklist](timurs-meeting-checklist.md) open. If you plan to use your Mac as a fallback, rehearse locally first so it has a sample catalogue and test purchase to show.

## 1. Start as a visitor

1. In the **Customer** profile, open the home page. Show the lead photograph, the rest of the collection and the **My purchases** link. If time permits, open the gallery on a phone to show how the layout adapts.
2. Open a published photograph. Point out the watermark, title and collection, and the technical details where available. Show the currency selector and the difference between the Personal and Commercial prices. If staging only has samples at the start, show the layout with a sample and review the full photo details after you publish the first upload. Open **Photo licences** in the footer to show both drafts, then return to the gallery.

**What Timurs should see.** Visitors can judge the photograph and see what the file and licence offer before buying. Illustrations labelled **Sample artwork** are for demonstration and cannot be purchased.

## 2. Let Timurs upload and publish

1. In **Admin**, choose **Admin**, enter your approved administrator address and request a link. Open it in that profile and confirm sign-in. Point out **Your collection**, **Add a new photo**, **Orders** and **Email outbox**.
2. Ask Timurs to choose **Add a new photo**, select the first file, and fill in its title, collection and description.
3. Set example GBP prices such as £12 for Personal and £45 for Commercial. Choose **Suggest EUR/USD from GBP**. Show the rate date and edit one suggested price to demonstrate that Timurs can set the final amounts himself. If the rate service is unavailable, enter the EUR and USD prices manually. Choose **Upload and save draft**.
4. After the shop returns to **Your collection**, show the **Draft** status and watermarked preview. In the **Customer** profile, refresh the gallery. The draft is absent. If you want to show the direct boundary, copy the draft preview’s image URL into the Customer profile and confirm it asks for administrator access.
5. Back in **Admin**, choose **Edit**, set **Visibility** to **Published** and choose **Save changes**. Refresh the **Customer** gallery, open the new photo and check its description, specifications and prices.
6. Choose **Use as lead photo** on the first photo. Publish the second photo and refresh the gallery to show that the first stays in the lead slot. Point out **Clear lead photo** so Timurs knows how to return to the automatic selection.

**What Timurs should see.** He can review a draft privately, choose his own prices and control which photograph opens the shop.

## 3. Make a guest purchase and open the receipt

1. In **Customer**, stay signed out and open the first demo photograph. Select **GBP** and **Personal**. Expand **Read the Personal licence draft**, tick the acceptance box, enter the chosen buyer email and select **Buy licence**.
2. On Stripe’s test Checkout page, show that the title, licence and amount match. Use card `4242 4242 4242 4242`, a future expiry and any three-digit CVC. Use sandbox details throughout. [Stripe test card instructions](https://docs.stripe.com/testing#how-to-use-test-cards)
3. In **Admin → Orders**, find the new order by the demo title and timestamp. Show the **Paid** status, amount, order reference and recorded licence.
4. Open the purchase email in the configured test inbox or find it in **Email outbox** for the demo buyer. Show the photo title and collection, then open the PDF receipt. Point out the recorded amount and licence. The outbox also has **Download PDF receipt**.
5. Open the purchase-access link in **Customer** and choose **Download original**. Open the downloaded file beside the gallery preview. Show the watermark on the preview and the size and quality of the downloaded original. Keep the order reference handy for the next steps.

**What Timurs should see.** The buyer gets the private download and a receipt even though they checked out as a guest.

## 4. Recover access, then create an account

1. In **Customer**, open **Resend purchase access** from the footer. Enter the same buyer email and select **Email my purchase access**. Open the fresh message in the Customer profile and choose **Confirm guest purchase access**. Find the order and download again.
2. Choose **End guest access**. Then choose **Sign in → Create an account (optional)** and request an email using the same address. Open it in **Customer** and choose **Create my account**.
3. Open **My purchases** and find the order reference from step 3. Expand **View purchased licence** and download the original again. Show that the earlier guest purchase appeared after verification.
4. Choose **Sign out**, then open **My purchases** to show that it requires a verified session. Try reopening the verification link to show that it has already been used. Use **Sign in to an existing account** to request a fresh link and choose **Confirm account sign-in**. If you’ve requested two emails close together, allow the on-screen resend timer to finish.

**What Timurs should see.** Buyers can return for another download whether they choose guest access or an optional private account.

## 5. Show the signed-in checkout and order checks

1. With the buyer signed in, open the second demo photo. Select **EUR** or **USD**, choose **Commercial**, read the draft and accept it. Show that the shop uses the buyer’s verified address automatically.
2. Select **Buy licence** and leave that Stripe test Checkout tab open. Switch to **Admin → Orders** and find this second order. The unresolved order should offer **Check payment**. Choose it, then allow the worker time to pick it up. Show that a checkout can be open without granting a download.
3. Return to Stripe and complete the test payment. Refresh **Orders** and **My purchases** to show the new paid order. If time is tight, you can leave this checkout unpaid and explain that it eventually expires.
4. Show the **Needs attention** filter in Orders and **Refresh delivery status** in the email outbox. If a genuine failed test email is available, show its reason and the recovery actions offered. With a healthy outbox, explain that the worker retries temporary failures, flags messages that need attention, and lets Timurs dismiss a warning after dealing with it.

**What Timurs should see.** He can tell whether the customer paid, find the purchase email, and see where a payment or message needs checking.

## 6. Take the first photograph off sale

1. In **Admin → Your collection**, choose **Unpublish photo** on the first photo. Verify that it says **Draft**. In **Customer**, refresh the gallery and revisit its photo page. The photo has disappeared from the shop and visitors cannot start a new checkout.
2. In **Customer → My purchases**, find the first order and download the original again. It is still available to the buyer who already paid. Show that **Visibility → Published → Save changes** puts the photo back on sale. Pin it again if you want it to lead the gallery.
3. Ask Timurs to do the unpublish or republish step himself. If he asks what happens when prices change, choose **Edit** and update the demo photo’s price and reopen the old receipt to show its original amount. Record any labels or steps he found unclear. Finish by signing out of administration.

**What Timurs should see.** He can take a photo off sale and bring it back himself. The buyer keeps the download they already paid for.

## If something delays the demo

- If Stripe shows payment succeeded but the shop shows an unresolved order, visit **Orders → Check payment** for that order if the button is available. Continue with the rest of the demo while the worker checks. Use the rehearsal receipt and download to illustrate the next step if needed.
- If an email is slow, check **Email outbox** and choose **Refresh delivery status**. Messages to the disposable buyer address stay in the private outbox. A temporary provider failure can lead to an automatic retry. For a used or expired access link, request a fresh email from the corresponding page.
- If you want to demonstrate a declined card, delayed payment notification or link expiry in more detail, run those checks separately using the [sandbox test guide](test-purchases.md). The main demo works with the normal staging services running.

Close by opening the [meeting checklist](timurs-meeting-checklist.md). Ask Timurs which photograph he wants to lead with, how he wants to price and license the first collection, and what he wants customers to see about each file. Record the decisions and any follow-up that needs an owner or date.
