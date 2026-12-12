# Private photo object storage

The app supports local files and private S3-compatible object storage. This milestone keeps the website local and Stripe in test mode. Cloud storage account setup and real-provider checks are separate from the automated simulator tests.

## How it works

New uploads use `PHOTO_STORAGE=local` by default, or `s3` when configured. PostgreSQL records each photo's backend and, for S3, its bucket and unique object prefix. Migration 005 marks existing photos as local. Changing the new-upload setting does not move existing photos or break local access. Test fixtures explicitly use local files unless testing S3.

On Amazon S3, the administrator's browser sends JPEG, PNG and RAW originals to a temporary private S3 key with a short-lived upload form for that key. The server reads the metadata, makes the watermarked JPEG and copies the exact original into the permanent photo prefix. Both original and preview objects are private. The public gallery receives only the preview through the app, after checking publication. Draft previews require administrator sign-in. A valid paid purchase and unexpired download token are required before streaming an original through the app. Returning a photo to draft hides its preview while preserving paid download access.

Previews are resized and stripped of source metadata. Originals keep their exact bytes and metadata. Image and download traffic goes through the application host. The server streams an original download without holding the file in memory. JPEG and PNG have a 50 MiB and 50-megapixel limit. Supported RAW files have a 250 MiB limit. The shop uses a usable embedded JPEG when available, then tries the RAW renderer if needed. The renderer runs one conversion at a time per web process and accepts up to 80 megapixels of sensor data. Both methods can look different from the RAW in editing software.

## Amazon S3 development setup

Use Michael's development AWS account now. Timurs should own the production account/billing later.

1. Create a separate **general-purpose S3 bucket** with a globally unique development name, for example `timurs-shop-dev-YOUR-SUFFIX`. Choose a region and record its actual code, such as `eu-west-2` for London.
2. Keep **all four Block Public Access settings enabled** at both account and bucket level. Keep **Object Ownership: Bucket owner enforced**, with ACLs disabled. Do not add a public bucket policy, website hosting, public access point, or CDN. Keep server-side encryption enabled. Versioning and tested independent backups are recommended before real assets or launch; versioning can increase costs and is not a complete backup plan.
3. Create a separate application IAM identity with programmatic access, or have your AWS administrator supply one. Do not use root-user keys or administrator credentials. For this local setup the app uses an access-key pair from `.env.local`.
4. Give that identity `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` only on the development bucket's `photos/*` and `raw-incoming/*` objects. `GetObject` also covers checking an object's existence with HEAD. The app does not need bucket creation, public-access configuration, ACL changes, or account-wide bucket listing. If using customer-managed KMS encryption, separately arrange the required key permissions; the simpler initial setup is S3-managed encryption.

Example IAM policy (replace the bucket name; have the AWS account owner apply it):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
    "Resource": [
      "arn:aws:s3:::YOUR-DEVELOPMENT-BUCKET/photos/*",
      "arn:aws:s3:::YOUR-DEVELOPMENT-BUCKET/raw-incoming/*"
    ]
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

## Enable direct photo uploads on Amazon S3

1. Apply migration 018 through the normal database migration command. Keep Perl available on the web service so it can run the bundled ExifTool on Linux or macOS.
2. In the bucket's **Permissions → Cross-origin resource sharing (CORS)**, allow `POST` from the shop's exact `APP_URL` origin. For example, use `https://staging.michaelelison.uk` for staging. Add `http://127.0.0.1:3000` only to a development bucket when testing locally. The example below is for staging and can be merged into existing rules. Keep Block Public Access enabled. CORS lets the browser use the signed upload and does not grant access to the bucket.

```json
[
  {
    "AllowedOrigins": ["https://staging.michaelelison.uk"],
    "AllowedMethods": ["POST"]
  }
]
```

3. Under **Management → Lifecycle rules**, expire objects under the prefix `raw-incoming/` after one day. For a versioned bucket, also expire noncurrent versions of that prefix and clean up expired delete markers. Keep the rule scoped to that prefix. The app normally clears the temporary upload after saving the draft. This rule covers abandoned and failed uploads.
4. Upload a representative RAW from Timurs’s camera and a JPEG or PNG over 20 MiB. Review **Original file and camera details**, publish and confirm the gallery previews are watermarked. Complete a sandbox RAW purchase and verify the downloaded file has the same extension and SHA-256 as the upload. Check that unsigned S3 reads are denied.

Direct uploads use Amazon S3 form uploads and conditional server-side copies. JPEG and PNG retain the regular upload path for local storage and other configured providers. [Amazon S3 CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html), [Amazon S3 POST policy](https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-HTTPPOSTConstructPolicy.html)

## Install the RAW preview renderer

Use Python 3.11 or newer. In the **Render web service** build command, run `npm run raw:setup` before `npm run build`. For example, use:

```sh
npm ci && npm run raw:setup && npm run build
```

For local RAW testing with S3, run `npm run raw:setup` once before starting the app. The command installs the renderer in the project's ignored `.raw-preview-packages` directory. If you already have the pinned dependencies installed in a separate Python environment, set `RAW_PREVIEW_PYTHON` to that environment's Python executable. The renderer is only used when the app finds no usable embedded JPEG. [RawPy documentation](https://github.com/letmaik/rawpy)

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

## Permanent deletion of unsold photos

The administrator can delete eligible drafts after confirming the operation. A confirmed sale or an unresolved checkout blocks deletion. The app removes the private original and preview files. On a versioned bucket it removes all versions and delete markers within the selected photo's storage prefix. An interrupted deletion leaves a retry under **Your collection → Incomplete photo deletions**.

The web service's S3 identity needs `s3:GetBucketVersioning` on the shop bucket. If bucket versioning is enabled or suspended, also grant `s3:ListBucketVersions` on that bucket with an `s3:prefix` condition of `photos/*`, and `s3:DeleteObjectVersion` on the bucket's `photos/*` object ARN. Keep the ordinary `s3:DeleteObject` permission for unversioned objects. The same permissions apply to the separate test reset command. [S3 operation permissions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html)

## Existing files, failures and handover

No automatic migration or deletion of existing originals occurs. Keeping existing photos local is useful during development. Before deployment, a developer must copy each local original/preview to private object storage, verify bytes/checksums, then update its recorded storage location. Keep the local sources/backups until verification is complete. A cross-account move to Timurs's bucket also needs a verified copy and database location updates; changing credentials alone does not move files. Paid orders reference the photo ID, so keeping IDs and migrating their locations preserves purchase relationships.

Each upload has a unique object prefix. Conditional writes prevent overwrites. If writing the preview fails, the newly written original is removed when possible, without deleting another upload. A timeout/crash or an uncertain database response may leave unreferenced objects; retaining them is safer than deleting an original that might have been committed. Reconcile against recorded database locations before deleting orphan prefixes. Never enable a blanket lifecycle deletion rule on originals: paid repeat downloads may depend on them.

### Report untracked uploads

After starting local PostgreSQL and applying the current migrations, run `npm run photos:report-untracked -- --local` from the project directory. This scans local photo directories and, when `PHOTO_STORAGE=s3`, the configured development bucket. From the deployed Render staging web service Shell, use `npm run photos:report-untracked -- --staging` to scan the staging bucket against the staging catalogue.

The report lists photo locations and asset names. It compares each location with all catalogue rows, including drafts and retired photos awaiting file removal. It reads the current S3 objects under `photos/` and excludes temporary `raw-incoming/` objects and older object versions. It reads no image contents and changes no files or records. A save in progress can temporarily appear untracked. Rerun the report after uploads finish before considering cleanup.

For the S3 report only, add this entry to the `Statement` array in the relevant IAM identity's existing policy. Replace `YOUR-BUCKET` with the development or staging bucket name. The resource is the bucket ARN and the condition limits listing to requests for `photos/`. [AWS prefix-scoped listing](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html#example-bucket-policies-condition-key-2)

```json
{
  "Sid": "ReportUntrackedPhotoUploads",
  "Effect": "Allow",
  "Action": "s3:ListBucket",
  "Resource": "arn:aws:s3:::YOUR-BUCKET",
  "Condition": {
    "StringEquals": { "s3:prefix": "photos/" }
  }
}
```

The current app is still development-only. Production HTTPS/authentication, deployed PostgreSQL, real email delivery, monitoring, restore drills and final customer policies remain later milestones.

References: [AWS Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html), [AWS conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html), [S3 API permissions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html), [Cloudflare S3 setup](https://developers.cloudflare.com/r2/get-started/s3/).
