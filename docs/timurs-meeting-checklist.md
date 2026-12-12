# Meeting with Timurs — decisions, accounts and launch checklist

Updated 8 December 2026. Tick completed tasks and record open decisions with an owner and target date in the meeting notes below. Keep the [step-by-step demo walkthrough](timurs-demo-walkthrough.md) and [current shop guide](current-functionality.md) open during the demonstration.

Michael's password-protected staging shop uses Render, PostgreSQL, private S3 storage, Stripe sandbox and Resend. Michael has verified admin upload and publication, sandbox Checkout, the purchase email and PDF receipt, secure original download, and access to an earlier guest order after account verification. Staging sends real messages to Michael's designated test inbox and uses test payments. Payment recovery and the clearer Orders page are ready for staging verification. Timurs's own sandbox and production accounts are still to be set up.

Do not put passwords, API keys, bank details, identity documents, or recovery codes into this checklist, GitHub, or chat. Record only decisions and whether access has been granted. Timurs should enter verification and banking details directly into the provider's own service.

## Before the meeting — Michael

- [ ] Bring a laptop with the project, working local database, and latest code.
- [ ] Bring the email addresses used for your Stripe/developer invitations, GitHub, and hosting access.
- [ ] Open the private staging shop and this checklist. Prepare a short demo of publishing a photo, a guest test purchase, the receipt and a repeat download.
- [ ] Ask Timurs to bring access to his email and phone for verification, plus a representative selection of photo files, including his largest originals.
- [ ] Ask Timurs to have the business, identity, tax, and bank information Stripe requests available privately. Do not ask him to send you copies in advance.

## 1. Establish ownership and business identity — together

- [ ] Confirm whether Timurs sells as a sole trader or through a company. Record the public trading name and the correct seller details for the website and receipts.
- [ ] Choose Timurs's owner/admin email, a customer support email, and who will answer purchase/download problems.
- [ ] Agree that Timurs owns the live Stripe account, domain, and production-service accounts. Michael receives an individual collaborator login. If development resources remain in Michael's accounts temporarily, document the eventual handover.
- [ ] Enable multifactor authentication on important accounts and let each owner retain their own recovery methods.
- [ ] Agree who can approve expenses, refunds, and changes to live payment settings.

Done when: the seller, account owner, support contact, and Michael's role are clear.

## 2. Create Stripe and grant access — Timurs leads; Michael assists

- [ ] Timurs creates or signs into Stripe with his own email and selects the correct UK business details.
- [ ] Create a sandbox/test environment for this shop.
- [ ] Invite Michael using his own login. Prefer access limited to the relevant sandbox initially. Accept the invitation and confirm Michael can access its API keys, events, and webhook tools.
- [ ] If using a live-account Developer role later, review its actual permissions together. It can create powerful API keys and is not a read-only role. Do not give account ownership or full administrator access merely to get development started.
- [ ] Timurs begins Stripe's requested identity/business verification himself. Record outstanding requirements; final activation can depend on completed website/business information.
- [ ] For live payouts, Timurs supplies the appropriate bank details directly to Stripe and checks ownership, payout currency, and schedule.
- [ ] Choose the public business name, support information, and a recognisable statement descriptor.
- [ ] Review GBP/EUR/USD payment acceptance, settlement currency, and applicable currency-conversion/payment fees in the account. These are separate from our shop's currency-price suggestions.
- [ ] Arrange for Michael to configure and test Timurs's sandbox after the meeting. The staging web service and worker will both need the key from that sandbox. Keep Michael's existing sandbox data separate. [Sandbox setup](test-purchases.md#later-switch-to-timurss-account)
- [ ] Confirm what Timurs will see in Orders when a purchase succeeds, expires or needs attention. Ask Timurs to find an order reference himself during the demo.

Access guidance: [Stripe user roles](https://docs.stripe.com/get-started/account/teams/roles), [sandbox-specific access](https://docs.stripe.com/sandboxes/dashboard/manage-access), [inviting team members](https://support.stripe.com/questions/invite-team-members-or-developers-to-access-your-stripe-account).

Done when: Timurs owns the account, Michael has the intended test access, a sandbox purchase works, and any activation requirements have an owner.

## 3. Decide exactly what is being sold — Timurs; Michael records

- [ ] Choose an initial collection and provide titles, descriptions, categories, and any required credits.
- [ ] Decide the actual downloadable product: high-quality JPEG only, TIFF, RAW, a ZIP bundle, or different formats for different licences. The current implementation accepts JPEG/PNG and delivers one original file.
- [ ] Inspect typical and largest file sizes and pixel dimensions. Check them against the JPEG and PNG limits of 50 MiB and 50 megapixels and the RAW file limit of 250 MiB. Try a RAW from each camera Timurs uses.
- [ ] Review the buyer-facing specifications using a representative JPEG and PNG. New uploads show delivered dimensions, format, download size, aspect ratio and the embedded colour profile where available. Agree any print guidance and whether older photos need their specifications recorded.
- [ ] Decide which location, date, camera and exposure details to publish. Review GPS, device identifiers and personal names in the files sold. The previews are stripped and the exact uploaded original is delivered, so prepare the sale files with the metadata Timurs wants buyers to receive.
- [ ] Confirm ownership/permission to sell each photograph and identify any people, property, artwork, or other content needing a release or restrictions on commercial use.
- [ ] Approve watermark wording/position, preview quality, logo/shop name, short biography, and contact details.
- [ ] Set personal and commercial GBP prices. Confirm the EUR/USD suggestion rule: dated rates, nearest 0.50, manual overrides, and fixed prices after saving.
- [ ] Decide whether there are per-photo prices, default prices by collection, discounts, or any products that must not have a commercial licence.

Done when: there is an upload-ready launch collection and a clearly defined product and price for each photo/licence.

## 4. Approve licences and customer policies — Timurs, with appropriate professional review

- [ ] Define personal-use rights: printing, personal devices/social posts, attribution, and sharing restrictions.
- [ ] Define commercial-use rights: allowed business uses, client work, seats/users, duration, territory, print/use limits, and prohibited uses. Decide whether any uses need a separate negotiated licence.
- [ ] Read the Personal and Commercial drafts from **Photo licences** in the shop footer. Confirm which terms Timurs wants, including non-exclusivity, copyright ownership, duration, territory, social use, credit and use for third-party clients. Have the final wording reviewed before live sales.
- [ ] Agree who can approve refunds and handle disputes. Walk through a duplicate purchase, the wrong file, a full refund, a partial refund and an open dispute. For each, record what happens to future download links and the licence, what the customer is told, and when access can be restored. Refer unsettled policy or licence questions to the appropriate adviser.
- [ ] Agree the repeat-download policy for a photo that is withdrawn permanently, including who can approve withdrawal, whether past buyers keep access and how they are contacted. Routine **Unpublish photo** preserves past buyers’ downloads. The current 30-day purchase links, five-minute download start window and one-hour resume window are test settings.
- [ ] Decide whether Timurs needs **Delete unsold draft** for duplicates or mistaken uploads. If added, it needs explicit confirmation and a check for associated orders or open checkouts. Agree who can handle exceptions for photos already sold.
- [ ] Prepare sale terms, a published privacy notice, and a support/refund process using the actual seller, services, and operating policies.
- [ ] Review the immediate-download consent/cancellation wording and how the app must record it and include it in confirmation emails. Avoid a blanket “digital downloads are never refundable” policy.

UK guidance requires explicit agreement to immediate digital delivery and acknowledgement of the effect on cancellation rights, with confirmation information supplied to the customer. This needs implementation as well as final wording: [GOV.UK online selling and downloads](https://www.gov.uk/online-and-distance-selling-for-businesses/online-selling).

Done when: final approved documents replace the current test terms and the required consent/confirmation behaviour is specified.

### Privacy decisions before launch

- [ ] Name the business responsible for customer data and choose the privacy contact. Confirm what the shop collects for orders, accounts, email, browser storage and support, why it needs each item, and who receives it. [ICO privacy notice guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/what-privacy-information-should-we-provide/)
- [ ] Agree retention and cleanup for orders, optional accounts, email records, expired access links, logs and backups. Assign someone to handle access, correction and deletion requests while preserving records required by law. Keep the privacy contact and response procedure in the handover notes. [ICO storage limitation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-protection-principles/a-guide-to-the-data-protection-principles/storage-limitation/)
- [ ] Map the roles, data locations and transfer arrangements for hosting, PostgreSQL, S3, payment and email providers. Check the appropriate processor agreements and whether Timurs needs to pay the ICO fee. [ICO fee checker](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee-self-assessment)
- [ ] If targeting EU buyers, confirm EU GDPR scope, whether Timurs needs an EU representative, and any market-specific cookie requirements. Agree whether the shop will use analytics or marketing before adding tracking. [European Data Protection Board guidance](https://www.edpb.europa.eu/documents/guideline/guidelines-32018-on-the-territorial-scope-of-the-gdpr-article-3-version-adopted_en)

## 5. Decide launch markets and tax treatment — Timurs and accountant

- [ ] Choose the countries where customers may buy at launch. Offering GBP/EUR/USD does not mean the business is ready to sell in every country.
- [ ] Confirm Timurs's VAT registration status and which sales records/invoices the accountant needs.
- [ ] Ask an accountant familiar with digital sales about UK, EU, and any intended US/other sales, including customer-location evidence, VAT/sales tax, business buyers, registrations, and whether displayed prices include tax.
- [ ] Decide which billing/location information must be collected even though public customer profiles will be minimal.
- [ ] Have Michael implement and test the resulting collection and tax rules before opening those markets.

HMRC explicitly includes automatically downloaded stock photographs in its digital-services examples; cross-border treatment depends on customer location and other facts. Stripe payment processing does not by itself settle the seller's tax obligations. [HMRC digital-services guidance](https://www.gov.uk/guidance/the-vat-rules-if-you-supply-digital-services-to-private-consumers).

Done when: the launch countries and tax/record-keeping requirements are confirmed. Escalate unresolved questions to the accountant instead of guessing during the meeting.

## 6. Domain, real email, hosting, and access — together

- [ ] Choose the domain and confirm who controls its registrar/DNS. Check whether Timurs already owns it through Crazy Domains or elsewhere. There is no need to commit the app hosting to the domain provider.
- [ ] Grant Michael appropriate delegated DNS/project access where supported, rather than sharing the owner's password.
- [ ] Choose support and sender addresses, for example `support@…` and `photos@…`. Decide who monitors replies and failed-delivery alerts.
- [ ] Set a monthly running-cost ceiling, an initial storage allowance, and who pays provider bills and receives cost alerts. Include database, original files, bandwidth, email, backups, and application hosting.
- [ ] Agree requirements and choose suitable application hosting, managed PostgreSQL, private object storage, and transactional email services with Michael. Provider selection can follow the meeting once volume/budget are known.
- [ ] Set up the selected production accounts in Timurs's ownership and invite Michael with the minimum useful project permissions.
- [ ] Michael configures the sending domain and provider-required DNS records, including SPF/DKIM and an appropriate DMARC policy; test real delivery to representative inboxes.
- [ ] Agree backup retention, whether to enable bucket versioning for recovery, and who keeps a separate copy of the original collection. GitHub backs up the code. Give permanent storage cleanup to the person responsible for maintenance.

Done when: domain control, delegated access, the budget, billing ownership, and provider-selection authority are agreed. Actual provider provisioning and DNS propagation may follow later.

## 7. Customer experience and everyday administration — Timurs demonstrates his needs

- [ ] Have Timurs try the staging administration himself. Ask him to sign in, upload, set GBP prices, review currency suggestions, publish and edit. Demonstrate **Unpublish photo** as the routine way to take a photo off sale, then republish it through **Visibility** when ready. Record anything confusing.
- [x] Timurs confirmed guest checkout and optional verified accounts with purchase history, repeat downloads, and access to earlier guest purchases after verification of the matching email.
- [ ] Review a purchase email and PDF receipt together. Confirm the final seller details, receipt wording and support address.
- [ ] Review the shop on a phone and a laptop. Pin a featured photograph in **Admin → Your collection**, approve the visual direction, and agree when to hide sample artwork from the customer gallery.
- [ ] Decide launch languages. The shop is currently English-only. If Timurs wants more languages, choose which ones and who will translate and approve the gallery, checkout, licences, privacy information, emails and receipts. Currency selection is separate.
- [ ] Choose Timurs's actual administrator email and decide whether Michael should keep access after handover.
- [ ] Agree who handles refunds, download resets, customer deletion requests, disputes, and urgent incidents.
- [ ] Identify the minimum handover material: a short illustrated guide or walkthrough, provider/account inventory, and a recovery/support contact.

For the design discussion, try a gallery catalogue look with warm ivory, charcoal and deep green, a serif for photograph titles and a readable sans-serif for controls. For the demo, pick one photograph that could open the home page and one whose full composition should be visible on its own page.

Done when: Timurs is comfortable with the workflow and the remaining customer/account requirements are confirmed.

## After the meeting — Michael's engineering work before launch

- [ ] Finish and test the Stripe sandbox journey using Timurs's account.
- [ ] Recheck verified guest-purchase linking and repeat downloads in the new sandbox setup.
- [ ] Verify Timurs's sending domain for production email, test retries and alerts, and apply the approved receipt, licence and consent content.
- [ ] Move database and private originals to production services; implement the agreed file sizes/formats and secure upload/download approach.
- [ ] Implement tax, billing details, final licences, cancellation consent, refund/dispute handling, and agreed download policies.
- [ ] Prepare production authentication, HTTPS/Secure cookies, secrets management, live webhooks, and production-safe access controls. The present development-only guards deliberately prevent production use; launch requires an explicit reviewed production configuration, not merely substituting a live Stripe key.
- [ ] Configure backups and demonstrate database/file restoration. Add monitoring for errors, webhook failures, email delivery, storage, and costs.
- [ ] Remove test data/wording from the production shop while preserving the sandbox for future testing.
- [ ] Run mobile, keyboard/accessibility, purchase failure/retry, email, and download tests on the deployed staging environment.
- [ ] Perform a security review of the actual production configuration and complete Timurs's final acceptance test.

## Launch day — Timurs approves; Michael operates

- [ ] Confirm seller verification/payout settings, approved content/policies/tax configuration, and operational ownership.
- [ ] Enable live payments only after explicit Timurs approval and production checks.
- [ ] Make an agreed small real purchase and verify the charge, order, actual email, licence, original download, and refund workflow. Check the first payout when Stripe schedules it.
- [ ] Confirm Timurs can operate the shop, owns its accounts, and knows how to obtain support.

## The useful outputs to bring back from the meeting

- [ ] Stripe owner established, Michael's sandbox invitation accepted, and any outstanding verification tasks recorded.
- [ ] Seller/trading details, admin/support emails, domain ownership, and delegated-access arrangements agreed.
- [ ] Representative original files, launch collection, file-format/size requirements, branding, and GBP prices supplied.
- [ ] Licence, refund, download, and customer-account decisions recorded, with legal/accounting questions assigned for follow-up.
- [ ] Launch countries, tax adviser/actions, hosting budget, billing owner, and support responsibilities agreed.

## Meeting notes

- Meeting date and attendees
- Decisions confirmed
- Decisions awaiting Timurs or an adviser
- Actions with owner and target date
