# Private photo object storage

The app supports local files and private S3-compatible object storage. This milestone keeps the website local and Stripe in test mode. Cloud storage account setup and real-provider checks are separate from the automated simulator tests.

## How it works

New uploads use `PHOTO_STORAGE=local` by default, or `s3` when configured. PostgreSQL records each photo's backend and, for S3, its bucket and unique object prefix. Migration 005 marks existing photos as local. Changing the new-upload setting does not move existing photos or break local access. Test fixtures explicitly use local files unless testing S3.

The server processes the original once, generates its watermarked preview, and uploads both files. Original bytes and metadata remain unchanged; generated previews are resized and stripped of original metadata. Both objects are private. Public gallery requests receive only the preview through the app, after checking publication; draft previews require administrator sign-in. A valid paid purchase and unexpired download token are required before streaming an original through the app. No public bucket URL, browser storage credentials, or presigned storage URL is exposed. Returning a photo to draft hides its preview while preserving paid download access.

This choice keeps the existing revocation and publication checks effective for every request. It also means image/download traffic passes through the future application host, whose bandwidth and streaming limits must be considered when choosing hosting. Originals stream rather than being fully buffered for every download. Upload/image processing still uses the existing 20 MiB/50 MP limits.

## Amazon S3 development setup

Use Michael's development AWS account now. Timurs should own the production account/billing later.

1. Create a separate **general-purpose S3 bucket** with a globally unique development name, for example `timurs-shop-dev-YOUR-SUFFIX`. Choose a region and record its actual code, such as `eu-west-2` for London.
2. Keep **all four Block Public Access settings enabled** at both account and bucket level. Keep **Object Ownership: Bucket owner enforced**, with ACLs disabled. Do not add a public bucket policy, website hosting, public access point, or CDN. Keep server-side encryption enabled. Versioning and tested independent backups are recommended before real assets or launch; versioning can increase costs and is not a complete backup plan.
3. Create a separate application IAM identity with programmatic access, or have your AWS administrator supply one. Do not use root-user keys or administrator credentials. For this local setup the app uses an access-key pair from `.env.local`.
4. Give that identity `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` only on the development bucket's `photos/*` objects. `GetObject` also covers checking an object's existence with HEAD. The app does not need bucket creation, public-access configuration, ACL changes, or account-wide bucket listing. If using customer-managed KMS encryption, separately arrange the required key permissions; the simpler initial setup is S3-managed encryption.

Example IAM policy (replace the bucket name; have the AWS account owner apply it):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
    "Resource": "arn:aws:s3:::YOUR-DEVELOPMENT-BUCKET/photos/*"
  }]
}
```

5. Preserve the existing settings in `.env.local` and add:

```dotenv
PHOTO_STORAGE=s3
S3_BUCKET=YOUR-DEVELOPMENT-BUCKET
S3_REGION=YOUR-BUCKET-REGION
S3_ACCESS_KEY_ID=YOUR-PRIVATE-ACCESS-KEY-ID
S3_SECRET_ACCESS_KEY=YOUR-PRIVATE-SECRET-ACCESS-KEY
```

For Amazon S3, leave `S3_ENDPOINT` unset. Keep all keys out of chat/Git; never prefix them with `NEXT_PUBLIC_`. These S3 settings are independent of Stripe keys. Restart `npm run dev` after changing configuration.

Temporary AWS credentials are supported: also set `S3_SESSION_TOKEN` to their session token, and refresh all three credential values together when they expire. Leave this setting unset for a long-lived IAM access-key pair. Production should use the eventual hosting platform's approved credential/role mechanism.

Cloudflare R2 can also be used: set `S3_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com`, `S3_REGION=auto`, and bucket-scoped Object Read & Write credentials. Disable both public `r2.dev` access and public custom domains. Other S3-compatible providers must support conditional PUT, GET, HEAD and DELETE. Remote endpoints require HTTPS; HTTP is permitted only for loopback test endpoints.

## Verify before relying on the bucket

```sh
npm run db:start
npm run storage:check
npm run storage:check -- --online
```

The offline check validates configuration, not credentials. The online check writes a tiny disposable image and watermarked preview, retrieves both, checks the original bytes, and deletes the objects. It can incur small storage/request charges. No customer data or existing photographs are used. It does not prove the bucket is private: verify AWS public-access settings and policies in the console. If a failed network request leaves a test object, the checker prints only its disposable prefix for cleanup, never secrets.

Then test the real app:

1. Upload a clearly labelled test image through administration. It must save as a draft; the original and watermarked previews should appear under `photos/PHOTO_ID/UPLOAD_ID/` in S3, and the original should not be written into `.local-data/photos/PHOTO_ID/`.
2. Inspect its preview while signed in. A separate signed-out browser must not see a draft preview or the original. Inspect Block Public Access and confirm unsigned object access fails.
3. Publish it and check the watermarked gallery/detail preview. Existing local photos should still display.
4. With the local Stripe listener running, complete a sandbox purchase, open the local purchase email and download the original. Compare it with the uploaded file. Check account history, guest recovery, and another buyer's lack of access.
5. Return the photo to draft: public preview access must stop; an existing paid download must still work. Invalid/expired download tokens must fail.
6. Test wrong credentials or a missing object: requests fail without exposing credentials or falling back to an unrelated local file. Restore the settings afterward.

Automated tests use the real S3 SDK against a disposable local HTTP simulator. They cover signed API requests, denied anonymous access in the simulator, exact original bytes, distinct upload prefixes, duplicate-write preservation, partial failure cleanup, streamed paid downloads, expired/unpaid access, recorded buckets, and simultaneous local/S3 storage. They do not establish AWS IAM policy correctness or prove that an actual AWS bucket is private. Real AWS verification remains required after configuration.

## Existing files, failures and handover

No automatic migration or deletion of existing originals occurs. Keeping existing photos local is useful during development. Before deployment, a developer must copy each local original/preview to private object storage, verify bytes/checksums, then update its recorded storage location. Keep the local sources/backups until verification is complete. A cross-account move to Timurs's bucket also needs a verified copy and database location updates; changing credentials alone does not move files. Paid orders reference the photo ID, so keeping IDs and migrating their locations preserves purchase relationships.

Each upload has a unique object prefix. Conditional writes prevent overwrites. If writing the preview fails, the newly written original is removed when possible, without deleting another upload. A timeout/crash or an uncertain database response may leave unreferenced objects; retaining them is safer than deleting an original that might have been committed. Reconcile against recorded database locations before deleting orphan prefixes. Never enable a blanket lifecycle deletion rule on originals: paid repeat downloads may depend on them.

The current app is still development-only. Production HTTPS/authentication, deployed PostgreSQL, real email delivery, monitoring, restore drills and final customer policies remain later milestones.

References: [AWS Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html), [AWS conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html), [S3 API permissions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html), [Cloudflare S3 setup](https://developers.cloudflare.com/r2/get-started/s3/).
