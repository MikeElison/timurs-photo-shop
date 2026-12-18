# Private photo storage runbook

Use this runbook to configure a development or staging bucket, verify its permissions and recover from upload or deletion issues. For formats, limits, previews and how the shop stores files, see [the upload architecture](shop-architecture.md#upload-and-publication-flow). [The handover checklist](production-handover-and-launch.md#5-back-up-and-transfer-the-approved-catalogue) covers moving approved files to Timurs’s account.

## Amazon S3 development setup

Use a bucket and IAM identity dedicated to the target test environment. Check the bucket, region and identity in the web service’s settings before changing policy. The development settings live in `.env.local` and the staging settings live in Render.

1. Create a separate **general-purpose S3 bucket** with a globally unique development name, for example `timurs-shop-dev-YOUR-SUFFIX`. Choose a region and record its actual code, such as `eu-west-2` for London.
2. Keep all four **Block Public Access** settings enabled at both account and bucket level. Keep **Object Ownership** at **Bucket owner enforced**, disable public serving features, and keep server-side encryption enabled. Assess the cost of retained versions and keep tested independent backups before relying on the bucket for production. [AWS Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)
3. Create a separate application IAM identity with programmatic access, or have your AWS administrator supply one. Do not use root-user keys or administrator credentials. For this local setup the app uses an access-key pair from `.env.local`.
4. Give that identity `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` only on that bucket's `photos/*` and `raw-incoming/*` objects. `GetObject` also covers checking an object's existence with HEAD. S3-managed encryption works with this setup. If using a customer-managed KMS key, arrange access to that key separately.

Replace the bucket name in this policy and have the AWS account owner apply it to the corresponding IAM identity.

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

5. Add the values privately to `.env.local` for development or to the web service's environment settings for staging.

```dotenv
PHOTO_STORAGE=s3
S3_BUCKET=YOUR-DEVELOPMENT-BUCKET
S3_REGION=YOUR-BUCKET-REGION
S3_ACCESS_KEY_ID=YOUR-PRIVATE-ACCESS-KEY-ID
S3_SECRET_ACCESS_KEY=YOUR-PRIVATE-SECRET-ACCESS-KEY
```

For Amazon S3, leave `S3_ENDPOINT` unset. Keep all keys out of chat/Git; never prefix them with `NEXT_PUBLIC_`. These S3 settings are independent of Stripe keys. Restart `npm run dev` after changing configuration.

Temporary AWS credentials are supported: also set `S3_SESSION_TOKEN` to their session token, and refresh all three credential values together when they expire. Leave this setting unset for a long-lived IAM access-key pair. Production should use the eventual hosting platform's approved credential/role mechanism.

For Cloudflare R2, use `S3_ENDPOINT=https://ACCOUNT_ID.r2.cloudflarestorage.com`, `S3_REGION=auto`, and bucket-scoped Object Read & Write credentials. Disable both public `r2.dev` access and public custom domains. Other S3-compatible providers must support conditional PUT, GET, HEAD and DELETE. Use HTTPS for remote endpoints. HTTP is permitted only for loopback test endpoints. [Cloudflare S3 setup](https://developers.cloudflare.com/r2/get-started/s3/)

## Enable direct photo uploads on Amazon S3

1. Apply the [current migrations](test-purchases.md#start-locally) through `npm run db:start` locally or `npm run db:migrate:staging` on staging. Keep Perl available on the web service so it can run the bundled ExifTool on Linux or macOS.
2. In the bucket's **Permissions → Cross-origin resource sharing (CORS)**, allow `POST` from the shop's exact `APP_URL` origin. Replace the example hostname below with your staging hostname. Use `http://127.0.0.1:3000` on the development bucket when testing the same flow locally. Keep Block Public Access enabled. The browser uses the short-lived signed form to authorise each upload.

```json
[
  {
    "AllowedOrigins": ["https://staging.example.com"],
    "AllowedMethods": ["POST"]
  }
]
```

3. Under **Management → Lifecycle rules**, expire objects under the prefix `raw-incoming/` after one day. For a versioned bucket, also expire noncurrent versions of that prefix and clean up expired delete markers. Keep the rule scoped to that prefix. The app normally clears the temporary upload after saving the draft. This rule covers abandoned and failed uploads.
4. Try a representative RAW from each camera and a JPEG or PNG over 20 MiB that fits the current 50 MiB limit. Follow the verification steps below. The same CORS, lifecycle and object permissions cover JPEG, PNG and RAW.

Direct uploads use Amazon S3 form uploads and conditional server-side copies. JPEG and PNG use the regular upload path for local storage and other configured providers. [Amazon S3 CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html) · [Amazon S3 POST policy](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html)

## Install the RAW preview renderer

Check `python3 --version` and use Python 3.11 or newer for both setup and preview generation. In the **Render web service** build command, run `npm run raw:setup` before `npm run build`.

```sh
npm ci && npm run raw:setup && npm run build
```

For local RAW testing with S3, run `npm run raw:setup` once before starting the app. The command installs the renderer in the project's ignored `.raw-preview-packages` directory. If you already have the pinned dependencies installed in a separate Python environment, set `RAW_PREVIEW_PYTHON` to that environment's Python executable. The renderer is only used when the app finds no usable embedded JPEG. [RawPy documentation](https://github.com/letmaik/rawpy)

## Verify before relying on the bucket

```sh
npm run storage:check
npm run storage:check -- --online
```

The offline check validates configuration format. The online check writes and retrieves a tiny disposable original and watermarked preview, compares the original bytes, and deletes both objects. It can incur small storage and request charges. Check the public-access settings and policies separately in AWS. If a failed request leaves a test object, the checker prints a disposable prefix you can inspect.

Then test the real app:

1. Upload a labelled test image as a draft. The original and watermarked previews should appear under `photos/PHOTO_ID/UPLOAD_ID/` in S3. The new upload should have no permanent files under `.local-data/photos/PHOTO_ID/`.
2. Check the draft preview with Admin, then open the same page in a signed-out browser and confirm it stays private. Confirm an unsigned request for the disposable S3 object is denied.
3. Publish and check the watermarked preview and the known **Original file and camera details**. Check that earlier photos stored locally still display when you change the default upload backend in development.
4. Make a [sandbox purchase](test-purchases.md#verify-a-sandbox-purchase). Check that the download has an extension matching the actual file format and the same bytes as the original, including after unpublishing. To compare a copy across machines, record the SHA-256 of each file and compare the results.
   - Try a [supported RAW original with a JPEG filename](shop-architecture.md#raw-originals-with-jpeg-filenames). Use the file as supplied or change only the ending of a disposable copy to `.jpg` or `.jpeg`. Test upper and lower case. For a Nikon NEF, look for **NEF (.nef)** in the confirmation, **Your collection** and **Edit → Original file and camera details**. Check the RAW dimensions, size and a separate watermarked JPEG. Confirm the public page honours the visibility choices and the buyer gets a `.nef` file. Repeat with representative files from Timurs’s other cameras.
   - Check a genuine `.jpeg` as a control. The download should end in `.jpg`. JPEG and PNG retain their 50 MiB and 50-megapixel limits. Only verified RAW originals qualify for the 250 MiB save limit. This uses the existing bucket policy, CORS, lifecycle and database schema.
5. In a disposable test environment, check how requests behave with the wrong credentials or a missing object. They should fail without exposing credentials or serving another file. Restore the test settings afterward.

Automated storage tests use the S3 SDK with a disposable local HTTP simulator. Coverage includes original-byte preservation, distinct upload prefixes, partial failure cleanup, and download access for recorded local and S3 locations. Synthetic containers exercise the native extension and both JPEG suffixes for all 12 RAW types through the metadata reader, private copy, preview and paid download. A separate sensor-only DNG test covers rendering with both a native and a JPEG name. The real bucket checks establish that the deployed policy and browser origin work. [Storage integration tests](../tests/integration/object-storage.test.ts) · [Direct upload tests](../tests/integration/direct-photo-upload.test.ts) · [RAW renderer tests](../tests/raw-preview/fallback.test.ts)

### Troubleshoot a staging upload

- If a RAW shows up as a JPEG on the computer, select it unchanged on the direct upload form. If recognition fails, check that the original is complete and the camera format is supported. A generic TIFF, an unsupported format or an ambiguous file needs review. Export a genuine JPEG or PNG only if that is the product for sale. The regular local form can explain that a file contains RAW data but needs direct uploads to save it as RAW.

- If an upload stops before creating a draft, check **Your collection** first, then retry the same image and details from the same upload form. For repeated failures, record the file type and size, HTTP status and time, and compare the browser’s failing request with web service logs. A staging request that reaches Next.js can log `Staging photo upload reached Next.js.` with a `cf-ray` or `rndr-id` trace value. Share those identifiers with support if needed. Keep request headers, cookies and signed upload fields private.
- For a failure on the browser-to-S3 request, check the exact origin in CORS, the bucket and region, and the IAM resource `arn:aws:s3:::YOUR-BUCKET/raw-incoming/*`. For a failure saving the completed draft, also check `photos/*` access and the database. Check for a usable embedded preview or an installed fallback renderer when the error concerns a RAW preview.

#### Staging JPEG retest

On 9 December 2026, posting a 5,493,079-byte JPEG to `/admin/photos/new` returned HTTP 403 with an empty response body. A larger JPEG uploaded successfully through the same form.

On 13 December 2026, the same JPEG saved as a draft with a watermarked preview using the signed browser upload to private S3. Render reported that HTTP request logs were unavailable for the earlier request. The cause of the original 403 remains unconfirmed.

## Permanent deletion of unsold photos

Follow [Timurs’s Admin guide](timurs-admin-guide.md#permanently-delete-an-unsold-draft) for deletion eligibility, confirmation and retry. Fix storage access before retrying an incomplete deletion.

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
