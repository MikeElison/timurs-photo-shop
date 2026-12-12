import { previewFilename, previewSizes, type PreviewSize, type PreviewVariants } from './responsive-previews';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, CopyObjectCommand,
  GetBucketVersioningCommand, ListObjectVersionsCommand, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { isPhotoId } from './catalog-validation';
import { contentRange, type OriginalRange } from './download-range';

export type StorageLocation = { backend: 'local' } | { backend: 's3'; bucket: string; prefix: string };
export type StagedPhotoObject = {
  bucket: string; key: string; etag: string;
  type: 'image/jpeg' | 'image/png' | 'application/octet-stream';
};
type PhotoObjectVersion = { Key: string; VersionId: string };
const bucketName = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
export const LOCAL_STORAGE: StorageLocation = { backend: 'local' };
export function storageLocation(id: string, value: StorageLocation = LOCAL_STORAGE): StorageLocation {
  if (!isPhotoId(id)) throw new Error('Invalid photo identifier.');
  if (process.env.STAGING_MODE === '1' && (value?.backend !== 's3' || value.bucket !== process.env.S3_BUCKET)) {
    throw new Error('Staging requires objects in its configured private bucket.');
  }
  if (value?.backend === 'local') return value;
  if (value?.backend !== 's3' || !bucketName.test(value.bucket) || !value.prefix.startsWith(`photos/${id}/`) || !isPhotoId(value.prefix.slice(`photos/${id}/`.length))) throw new Error('Invalid photo storage location.');
  return value;
}
export function uploadStorage(id: string): StorageLocation {
  const backend = process.env.PHOTO_STORAGE ?? 'local';
  if (backend === 'local') return storageLocation(id);
  if (backend !== 's3') throw new Error('Unknown PHOTO_STORAGE setting.');
  return storageLocation(id, { backend: 's3', bucket: process.env.S3_BUCKET ?? '', prefix: `photos/${id}/${randomUUID()}` });
}

export function directPhotoUploadsEnabled() {
  if (process.env.PHOTO_STORAGE !== 's3') return false;
  const endpoint = process.env.S3_ENDPOINT;
  if (!endpoint) return true;
  const hostname = URL.parse(endpoint)?.hostname;
  return !!hostname && (hostname.endsWith('.amazonaws.com') || hostname.endsWith('.amazonaws.com.cn')
    || hostname === 'localhost' || hostname === '127.0.0.1');
}
let cached: { identity: string; client: S3Client } | undefined;
const storageTimeoutMs = 30_000;
function photoContentType(type: string | undefined) {
  return type === 'application/octet-stream' || type === 'image/png' ? type : 'image/jpeg';
}
export function objectClient() {
  const endpoint = process.env.S3_ENDPOINT;
  if (endpoint) {
    const url = new URL(endpoint);
    const localEndpoint = process.env.STAGING_MODE !== '1' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !localEndpoint) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Use a secure S3 API endpoint.');
  }
  if (!process.env.S3_REGION || !process.env.S3_ACCESS_KEY_ID || !process.env.S3_SECRET_ACCESS_KEY) throw new Error('Configure private S3 credentials and region.');
  const identity = JSON.stringify([endpoint, process.env.S3_REGION, process.env.S3_ACCESS_KEY_ID, process.env.S3_SECRET_ACCESS_KEY, process.env.S3_SESSION_TOKEN]);
  if (cached?.identity === identity) return cached.client;
  const client = new S3Client({
    region: process.env.S3_REGION, endpoint, forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY, sessionToken: process.env.S3_SESSION_TOKEN },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: new NodeHttpHandler({
      connectionTimeout: 5000, requestTimeout: storageTimeoutMs, throwOnRequestTimeout: true,
      socketTimeout: storageTimeoutMs,
    }), maxAttempts: 2,
  });
  cached = { identity, client };
  return client;
}
export class ObjectPhotoStore {
  constructor(private client = objectClient(), private readonly deadlineMs = storageTimeoutMs) {}

  private async withinDeadline<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation(controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            const error = new DOMException('Storage request timed out.', 'TimeoutError');
            reject(error);
            controller.abort(error);
          }, this.deadlineMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async put(location: Extract<StorageLocation, { backend: 's3' }>, original: Buffer | StagedPhotoObject, preview: Buffer, variants: PreviewVariants = {}) {
    // Every upload owns a unique prefix and cleans up only its completed writes.
    const written: string[] = [];
    const put = async (name: string, bytes: Buffer, type: string) => {
      const key = location.prefix + '/' + name;
      await this.withinDeadline(abortSignal => this.client.send(new PutObjectCommand({
        Bucket: location.bucket, Key: key, Body: bytes,
        ContentType: type, CacheControl: 'private, no-store', IfNoneMatch: '*',
      }), { abortSignal }));
      written.push(key);
    };
    try {
      if (Buffer.isBuffer(original)) await put('original', original, originalType(original));
      else {
        const key = location.prefix + '/original';
        await this.withinDeadline(abortSignal => this.client.send(new CopyObjectCommand({
          Bucket: location.bucket, Key: key, CopySource: original.bucket + '/' + original.key,
          CopySourceIfMatch: original.etag, MetadataDirective: 'REPLACE',
          ContentType: original.type, CacheControl: 'private, no-store',
        }), { abortSignal }));
        written.push(key);
      }
      await put(previewFilename(), preview, 'image/jpeg');
      for (const size of previewSizes) {
        const bytes = variants[size];
        if (bytes) await put(previewFilename(size), bytes, 'image/jpeg');
      }
    } catch (error) {
      await Promise.allSettled(written.map(key => this.delete(location.bucket, key)));
      throw error;
    }
  }
  async remove(location: Extract<StorageLocation, { backend: 's3' }>, sizes: readonly PreviewSize[] = []) {
    const names = ['original', previewFilename(), ...sizes.map(previewFilename)];
    await Promise.all(names.map(name => this.delete(location.bucket, `${location.prefix}/${name}`)));
  }
  async *listPhotoObjectKeys(bucket: string) {
    if (!bucketName.test(bucket)) throw new Error('Invalid photo bucket name.');
    let cursor: string | undefined;
    const seenCursors = new Set<string>();
    for (;;) {
      const page = await this.withinDeadline(abortSignal => this.client.send(new ListObjectsV2Command({
        Bucket: bucket, Prefix: 'photos/', ContinuationToken: cursor,
      }), { abortSignal }));
      for (const { Key } of page.Contents ?? []) if (Key) yield Key;
      if (!page.IsTruncated) return;
      if (!page.NextContinuationToken || seenCursors.has(page.NextContinuationToken)) {
        throw new Error('Could not complete the photo object listing.');
      }
      cursor = page.NextContinuationToken;
      seenCursors.add(cursor);
    }
  }
  async versionsForRemoval(location: Extract<StorageLocation, { backend: 's3' }>): Promise<PhotoObjectVersion[] | null> {
    const bucket = location.bucket;
    const versioning = await this.withinDeadline(abortSignal => this.client.send(new GetBucketVersioningCommand({ Bucket: bucket }), { abortSignal }));
    if (!versioning.Status) return null;
    const prefix = location.prefix + '/';
    const versions: PhotoObjectVersion[] = [];
    let keyMarker: string | undefined, versionMarker: string | undefined;
    for (;;) {
      const page = await this.withinDeadline(abortSignal => this.client.send(new ListObjectVersionsCommand({
        Bucket: bucket, Prefix: prefix, KeyMarker: keyMarker, VersionIdMarker: versionMarker,
      }), { abortSignal }));
      for (const { Key, VersionId } of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
        if (Key?.startsWith(prefix) && VersionId) versions.push({ Key, VersionId });
      }
      if (!page.IsTruncated) return versions;
      if (!page.NextKeyMarker || (page.NextKeyMarker === keyMarker && page.NextVersionIdMarker === versionMarker)) {
        throw new Error('Could not list all versions of the photo.');
      }
      keyMarker = page.NextKeyMarker;
      versionMarker = page.NextVersionIdMarker;
    }
  }
  async removeVersions(location: Extract<StorageLocation, { backend: 's3' }>, versions: readonly PhotoObjectVersion[]) {
    for (let first = 0; first < versions.length; first += 1000) {
      const objects = versions.slice(first, first + 1000);
      if (objects.some(({ Key }) => !Key.startsWith(location.prefix + '/'))) throw new Error('Object is outside the photo prefix.');
      const result = await this.withinDeadline(abortSignal => this.client.send(new DeleteObjectsCommand({
        Bucket: location.bucket, Delete: { Objects: objects, Quiet: true },
      }), { abortSignal }));
      if (result.Errors?.some(({ Code }) => Code !== 'NoSuchKey' && Code !== 'NoSuchVersion')) {
        throw new Error('Some object versions could not be deleted.');
      }
    }
  }
  private delete(bucket: string, key: string) {
    return this.withinDeadline(abortSignal => this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal }));
  }
  async head(location: Extract<StorageLocation, { backend: 's3' }>, name = 'original') {
    const result = await this.withinDeadline(abortSignal => this.client.send(new HeadObjectCommand({
      Bucket: location.bucket, Key: `${location.prefix}/${name}`,
    }), { abortSignal }));
    if (!result.ContentLength) throw new Error('Photo asset is empty.');
    return { size: result.ContentLength, type: photoContentType(result.ContentType), etag: result.ETag };
  }
  preview(location: Extract<StorageLocation, { backend: 's3' }>, size?: PreviewSize) {
    return this.withinDeadline(async abortSignal => {
      const result = await this.client.send(new GetObjectCommand({
        Bucket: location.bucket, Key: `${location.prefix}/${previewFilename(size)}`,
      }), { abortSignal });
      if (!result.Body) throw new Error('Preview unavailable.');
      const bytes = await result.Body.transformToByteArray();
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    });
  }
  async original(location: Extract<StorageLocation, { backend: 's3' }>, range?: OriginalRange) {
    // Bound the request through its headers. The socket idle timeout then
    // protects the body while allowing a download that keeps making progress.
    const result = await this.withinDeadline(abortSignal => this.client.send(new GetObjectCommand({
      Bucket: location.bucket, Key: `${location.prefix}/original`,
      ...(range && { Range: `bytes=${range.start}-${range.end}`, IfMatch: range.etag }),
    }), { abortSignal }));
    if (!result.Body) throw new Error('Original unavailable.');
    const body = result.Body.transformToWebStream();
    if (range && (result.$metadata.httpStatusCode !== 206 || result.ContentRange !== contentRange(range) || result.ContentLength !== range.end - range.start + 1 ||
        (range.etag && result.ETag !== range.etag))) {
      await body.cancel().catch(() => {});
      throw new Error('Storage did not return the requested range.');
    }
    return { body, size: result.ContentLength, type: photoContentType(result.ContentType), etag: result.ETag };
  }
}
export function storageFailureKind(error: unknown) {
  if (!error || typeof error !== 'object') return 'unavailable';
  const { name, code, $metadata } = error as { name?: unknown; code?: unknown; $metadata?: { httpStatusCode?: number } };
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ETIMEDOUT') return 'timeout';
  if (name === 'NoSuchKey' || name === 'NotFound' || code === 'ENOENT' || $metadata?.httpStatusCode === 404) return 'missing';
  if (name === 'AccessDenied' || code === 'EACCES' || $metadata?.httpStatusCode === 403) return 'denied';
  return 'unavailable';
}
export function originalType(bytes: Buffer) {
  return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : 'image/jpeg';
}
