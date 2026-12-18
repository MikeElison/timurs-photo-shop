import 'server-only';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { InputError, isPhotoId, type photoFields } from './catalog-validation';
import { db } from './db';
import { directPhotoUploadsEnabled, objectClient, storageFailureKind, uploadStorage } from './object-storage';
import { hasRawHeader, rawHeaderLength, uploadFormat, type RawFormat, type UploadFormat } from './photo-metadata';
import { photoFingerprint, prepareImageDraft, savePreparedDraft } from './photo-upload';
import { readRawDetails, withPhotoFolder } from './read-photo-details';
import { MAX_RAW_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MAX_UPLOAD_MIB } from './upload-limits';

const objectKey = (id: string) => 'raw-incoming/' + id;
const fileType = 'application/octet-stream';

function checkUploadSize(bytes: number, format: UploadFormat | 'auto') {
  if (format === 'jpeg' || format === 'png') {
    if (bytes > MAX_UPLOAD_BYTES) throw new InputError(`Choose a JPEG or PNG up to ${MAX_UPLOAD_MIB} MiB.`);
  } else if (bytes > MAX_RAW_UPLOAD_BYTES) throw new InputError('Choose a supported camera RAW file up to 250 MiB.');
}

export async function startDirectPhotoUpload(email: string, form: FormData) {
  const attempt = form.get('attemptId');
  const name = form.get('name');
  const size = form.get('size');
  const byteCount = Number(size);
  const extension = typeof name === 'string' ? uploadFormat(name) : undefined;
  if (typeof attempt !== 'string' || !isPhotoId(attempt) || typeof name !== 'string' || !extension
    || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name) || typeof size !== 'string'
    || !/^\d+$/.test(size) || byteCount < 1) {
    throw new InputError('Choose a valid JPEG, PNG or supported camera RAW file.');
  }
  // The browser hint only affects the temporary upload allowance. Keep the original name and extension.
  const possibleRaw = extension === 'jpeg' && (form.get('rawCandidate') === '1' || form.get('nefCandidate') === '1');
  checkUploadSize(byteCount, possibleRaw ? 'auto' : extension);
  const id = randomUUID();
  const storage = uploadStorage(id);
  if (storage.backend !== 's3' || !directPhotoUploadsEnabled()) throw new InputError('Direct uploads require private Amazon S3 storage.');
  const signed = await createPresignedPost(objectClient(), {
    Bucket: storage.bucket, Key: objectKey(id), Expires: 15 * 60,
    Fields: { 'Content-Type': fileType },
    Conditions: [{ 'Content-Type': fileType }, ['content-length-range', byteCount, byteCount]],
  });
  await db.query('DELETE FROM raw_photo_uploads WHERE expires_at<=now()');
  await db.query(`INSERT INTO raw_photo_uploads(id,admin_email,attempt_id,bucket,extension,original_name,byte_count,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,now() + interval '1 hour')`,
  [id, email, attempt, storage.bucket, extension, name, byteCount]);
  return { id, ...signed };
}

export async function saveDirectPhotoDraft(email: string, id: string, attempt: string, fields: ReturnType<typeof photoFields>,
  onRecognised?: (format: RawFormat) => void) {
  if (!isPhotoId(id)) throw new InputError('Start the photo upload again.');
  const result = await db.query<{ bucket: string; extension: string; original_name: string; byte_count: number }>(
    `SELECT bucket,extension,original_name,byte_count FROM raw_photo_uploads
     WHERE id=$1 AND admin_email=$2 AND attempt_id=$3 AND expires_at>now()`, [id, email, attempt]);
  const intent = result.rows[0];
  const storage = uploadStorage(id);
  const extension = intent && uploadFormat('.' + intent.extension);
  if (!extension || storage.backend !== 's3' || storage.bucket !== intent.bucket || !directPhotoUploadsEnabled()) {
    throw new InputError('Start the photo upload again.');
  }
  const key = objectKey(id);
  const client = objectClient();
  const outcome = await withPhotoFolder(async folder => {
    // The browser uploads directly to S3. Process from a private temporary file with bounded memory.
    // A .jpeg suffix can make ExifTool read ORF and RW2 as ordinary TIFFs.
    const path = join(folder, extension === 'jpeg' || extension === 'png' ? 'original' : 'original.' + extension);
    const hash = photoFingerprint(fields);
    const signal = AbortSignal.timeout(120_000);
    const object = await client.send(new GetObjectCommand({ Bucket: intent.bucket, Key: key }), { abortSignal: signal }).catch(error => {
      if (storageFailureKind(error) === 'missing') throw new InputError('The photo did not reach private storage. Upload it again.');
      throw error;
    });
    const body = object.Body;
    if (!body || !object.ETag || object.ContentLength !== intent.byte_count) {
      await body?.transformToWebStream().cancel();
      throw new InputError('The photo upload is incomplete. Upload it again.');
    }
    const header = Buffer.alloc(rawHeaderLength);
    let bytesRead = 0;
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (bytesRead < header.length) header.set(chunk.subarray(0, header.length - bytesRead), bytesRead);
        bytesRead += chunk.length;
        if (bytesRead > intent.byte_count) return callback(new InputError('The photo upload is larger than expected.'));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(body.transformToWebStream() as Parameters<typeof Readable.fromWeb>[0]), verify,
      createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
    if (bytesRead !== intent.byte_count) throw new InputError('The photo upload is incomplete. Upload it again.');
    // A JPEG name can be misleading. Never pass an assumed RAW extension to identification.
    const format = extension === 'jpeg' && hasRawHeader(header.subarray(0, bytesRead)) ? 'auto' : extension;
    checkUploadSize(bytesRead, format);
    const type = format === 'jpeg' ? 'image/jpeg' : format === 'png' ? 'image/png' : fileType;
    return savePreparedDraft(attempt, fields, hash.digest('hex'), { bucket: intent.bucket, key, etag: object.ETag, type }, async () => {
      if (format === 'jpeg' || format === 'png') return prepareImageDraft(path, intent.original_name, format);
      const raw = await readRawDetails(path, folder, intent.original_name, format);
      if (format === 'auto') onRecognised?.(raw.format);
      return {
        ...raw.processed, format: raw.format, byteLength: bytesRead, colourProfile: raw.colourProfile,
        originalWidth: raw.originalWidth, originalHeight: raw.originalHeight, capture: raw.capture,
      };
    });
  });
  if (outcome !== 'unconfirmed') {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: intent.bucket, Key: key }), { abortSignal: AbortSignal.timeout(5_000) });
      await db.query('DELETE FROM raw_photo_uploads WHERE id=$1', [id]);
    } catch { console.warn('Could not clear a temporary photo upload. Check the raw-incoming lifecycle rule.'); }
  }
  return outcome;
}
