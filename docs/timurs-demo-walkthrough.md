# In-person shop demonstration with Timurs

Allow about 35–45 minutes. Sit together and follow one photograph from upload through purchase, then take it off sale. Use the password-protected staging shop and point out the **Private staging** banner and **Stripe test mode** before starting.

## Who uses which computer

- **Timurs runs Admin on his computer.** Open the staging URL in his browser. Help him sign in to the shop’s admin area once and then hand him the controls. For this demonstration, Michael can open the one-use link for his approved staging administrator address in that Admin browser and confirm it there. Michael can keep his mailbox open on his own computer. Timurs can use his own address if it has been approved in staging and the link can be retrieved through the private outbox from an existing admin session.
- **Michael runs Customer on his computer.** Open the same staging URL, enter the staging password, and begin signed out of the shop. The staging password gives access to the demo site. Admin sign-in and customer sign-in are separate.
- **One-computer fallback.** Use two separate browser profiles, or a normal and a private window. Label them Admin and Customer. Two ordinary tabs in the same profile share the shop’s sign-in state.

## Decide where the demo emails will go

Staging sends real email through Resend only when the recipient is the exact configured test inbox. If that is Michael’s email, he receives the eligible messages addressed to that email, whichever computer requests them. Messages addressed to other test buyers appear in **Admin → Email outbox**. The shop keeps each message under its original recipient address.

For the full guest-to-account demonstration, use a fresh address such as `timurs-demo-YYYYMMDD@example.invalid` for **Customer**. Use it unchanged at checkout, for guest recovery, and when creating the account. When Timurs sees its message in the outbox, copy the full link shown and open it in Michael’s Customer browser. The PDF is available in the outbox once the worker has prepared it. A new browser window alone cannot make an existing buyer address eligible for account creation again.

If Michael’s configured inbox has never been used to create a staging customer account, it can serve as the fresh buyer address and show real delivery throughout. Otherwise, show real delivery with the administrator sign-in email and use the fresh test address for the customer journey.

## Before the meeting

- [ ] On Michael’s computer, confirm that the staging web service and worker run the latest build, migrations 016 and 017 are in place, and both services use the same staging test inbox setting. Check that the inbox receives an admin sign-in message. Confirm that a rehearsal guest purchase produces an email, PDF and working download. Keep that receipt handy to show if a demo message is slow. Use a different buyer address for the rehearsal if you plan to register the demo buyer.
- [ ] Bring two approved test images of different orientations, ideally a portrait and a landscape. Test the exact JPEG or PNG files on staging beforehand. Each must be within 50 MiB and 50 megapixels. Label them with distinct titles such as **TEST — Evening light** and **TEST — Mountain path** and a collection such as **TEST — Landscapes**. Have the files on the computer Timurs will use to upload them.
- [ ] Have the staging URL and password available for both browsers. Open the test inbox on Michael’s device and keep a fresh test buyer address to hand.
- [ ] Keep the [current shop guide](current-functionality.md) and [meeting checklist](timurs-meeting-checklist.md) open. If you plan to use your Mac as a fallback, rehearse locally first so it has a sample catalogue and test purchase to show.

## 1. Start as a visitor

1. In the **Customer** profile, open the home page. Show the lead photograph, the rest of the collection and the **My purchases** link. If time permits, open the gallery on a phone to show how the layout adapts.
2. Open a published photograph. Point out the watermark, title and collection, and the technical details where available. Show the currency selector and the difference between the Personal and Commercial prices. If staging only has samples at the start, show the layout with a sample and review the full photo details after you publish the first upload. Open **Photo licences** in the footer to show both drafts, then return to the gallery.

**What Timurs should see.** Visitors can judge the photograph and see what the file and licence offer before buying. Illustrations labelled **Sample artwork** are for demonstration and cannot be purchased.

## 2. Let Timurs upload and publish

1. In Timurs’s browser, choose **Admin** and request a link for the approved address chosen above. Open the link in his Admin browser and confirm sign-in. Hand him the controls. Point out **Your collection**, **Add a new photo**, **Orders** and **Email outbox**.
2. Ask Timurs to choose **Add a new photo**, select the first file, and fill in its title, collection and description. Add a short image description for someone who cannot see the photo.
3. Set example GBP prices such as £12 for Personal and £45 for Commercial. Choose **Suggest EUR/USD from GBP**. Show the rate date and edit one suggested price to demonstrate that Timurs can set the final amounts himself. If the rate service is unavailable, enter the EUR and USD prices manually. Choose **Upload and save draft**.
4. After the shop returns to **Your collection**, show the **Draft** status and watermarked preview. Choose **Status → Draft** and show that the list updates immediately. Try **Sort by → Last edited** and **Order → Newest first**. On Michael’s Customer screen, refresh the gallery to show the draft stays private.
5. In **Admin**, choose **Edit**, set **Visibility** to **Published** and choose **Save changes**. The shop checks the original and its previews before publishing. It returns to the same filtered view. Change **Status** to **Published** to find the photo you just published, then show its publication and edit dates. On the Customer screen, refresh the gallery and open the photo to check its description, specifications and prices.
6. Choose **Use as lead photo** on the first photo. Upload and publish the second, then refresh the Customer gallery to show that the first stays in the lead slot. Point out **Clear lead photo** so Timurs knows how to return to the automatic selection. If the lead is a portrait, show how it fits on a narrow screen.

**What Timurs should see.** He can review a draft privately, choose his own prices and control which photograph opens the shop.

## 3. Make a guest purchase and open the receipt

1. In **Customer**, stay signed out and open the first demo photograph. Select **GBP** and **Personal**. Expand **Read the Personal licence draft**, tick the acceptance box, enter the chosen buyer email and select **Buy licence**.
2. On Stripe’s test Checkout page, show that the title, licence and amount match. Use card `4242 4242 4242 4242`, a future expiry and any three-digit CVC. Use sandbox details throughout. [Stripe test card instructions](https://docs.stripe.com/testing#how-to-use-test-cards)
3. In **Admin → Orders**, use **Find orders** and the demo buyer email if needed. Show the photo title, **Paid** status, amount, order reference and recorded licence on the newest order.
4. Open the purchase email in Michael’s configured inbox if it was addressed there. For a disposable buyer, Timurs opens **Email outbox**, finds the message to that buyer and chooses **Download PDF receipt**. Use **Refresh delivery status** if it is still queued. Show the photo title, collection, amount and licence in the PDF.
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
2. Select **Buy licence** and leave that Stripe test Checkout tab open. Timurs finds the second order in **Admin → Orders**. The unresolved order should offer **Check payment**. Choose it, then allow the worker time to pick it up. Show that an open checkout grants no download. If sign-in changed after the buyer opened the photo page, reload it and review the email before continuing.
3. Return to Stripe and complete the test payment. Refresh **Orders** and **My purchases** to show the new paid order. If time is tight, you can leave this checkout unpaid and explain that it eventually expires.
4. Show the **Needs attention** filter in Orders and **Refresh delivery status** in the email outbox. Explain that **Verify Stripe session** is available if an unresolved order has no saved checkout and Michael has found its matching test session in Stripe. If a genuine failed test email is available, show the reason and the recovery actions offered. In a healthy outbox, explain the retry and warning controls.

**What Timurs should see.** He can tell whether the customer paid, find the purchase email, and see where a payment or message needs checking.

## 6. Take the first photograph off sale

1. In **Admin → Your collection**, choose **Unpublish photo** on the first photo. Verify that it says **Draft**. In **Customer**, refresh the gallery and revisit its photo page. The photo has disappeared from the shop and visitors cannot start a new checkout.
2. In **Customer → My purchases**, find the first order and download the original again. It is still available to the buyer who already paid. Show that **Visibility → Published → Save changes** puts the photo back on sale. Pin it again if you want it to lead the gallery.
3. Ask Timurs to do the unpublish or republish step himself. You can also edit the demo price and reopen the old receipt to show the amount paid at the time. Record any labels or steps he found unclear. Agree which demo photos to leave as drafts and finish by signing out of both browsers and closing private messages.

**What Timurs should see.** He can take a photo off sale and bring it back himself. The buyer keeps the download they already paid for.

## If something delays the demo

- If an upload response is interrupted, retry the same photo and details in the same upload form. The shop will recognise the same attempt even after a refresh. If the known staging 403 recurs, use the rehearsed spare image and record the new Ray ID for follow-up.
- If Stripe shows payment succeeded but the shop shows an unresolved order, choose **Check payment** for that order if available. If the saved session is missing, use **Verify Stripe session** with its matching `cs_test_…` ID from Stripe. Continue with the rest of the demo while the worker checks. Use the rehearsal receipt and download if needed.
- If an email is slow, check **Email outbox** and choose **Refresh delivery status**. Messages to the disposable buyer address stay in the private outbox. A temporary provider failure can lead to an automatic retry. For a used or expired access link, request a fresh email from the corresponding page.
- If you want to demonstrate a declined card, delayed payment notification or link expiry in more detail, run those checks separately using the [sandbox test guide](test-purchases.md). The main demo works with the normal staging services running.

Close by opening the [meeting checklist](timurs-meeting-checklist.md). Ask Timurs which photograph he wants to lead with, how he wants to price and license the first collection, and what he wants customers to see about each file. Record the decisions and any follow-up that needs an owner or date.
