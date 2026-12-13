# Timurs Photography

A photography shop built with TypeScript, Next.js and PostgreSQL. Buyers choose a Personal or Commercial licence in GBP, EUR or USD. The shop shows watermarked previews, keeps originals private, and offers guest checkout and optional email-verified accounts.

The working shop runs locally and on private Render staging with Stripe sandbox payments. The go-live checklist covers the work needed before opening real sales.

## Guides

| If you need to… | Start here |
| --- | --- |
| Run the shop, publish photos or help a buyer | [Timurs’s Admin guide](docs/timurs-admin-guide.md) · [Editable Word copy](docs/timurs-admin-guide.docx) |
| Understand the code, features and services | [Shop architecture](docs/shop-architecture.md) |
| Prepare the launch and transfer ownership to Timurs | [Handover and go-live checklist](docs/production-handover-and-launch.md) |
| Set up a Mac or rehearse a purchase on Render | [Local and staging runbook](docs/test-purchases.md) |
| Configure and check S3 or troubleshoot uploads | [Private photo storage runbook](docs/object-storage.md) |

## Developer entry points

- [Start the app locally](docs/test-purchases.md#start-locally) and [configure the Stripe sandbox](docs/test-purchases.md#create-your-stripe-sandbox).
- [Set up private staging](docs/test-purchases.md#private-staging) and [run the hosted checks](docs/test-purchases.md#verify-on-the-host).
- [Run the automated checks](docs/test-purchases.md#automated-verification) or view **Actions → Shop checks** and **Dependency advisories** in GitHub.
