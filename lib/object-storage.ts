import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { isPhotoId } from './catalog-validation';

export type StorageLocation = { backend: 'local' } | { backend: 's3'; bucket: string; prefix: string };
export const LOCAL_STORAGE: StorageLocation = { backend: 'local' };
export function storageLocation(id: string, value: StorageLocation = LOCAL_STORAGE): StorageLocation {
  if (!isPhotoId(id)) throw new Error('Invalid photo identifier.');
  if (process.env.STAGING_MODE === '1' && (value?.backend !== 's3' || value.bucket !== process.env.S3_BUCKET)) {
    throw new Error('Staging requires objects in its configured private bucket.');
  }
  if (value?.backend === 'local') return value;
  if (value?.backend !== 's3' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value.bucket) || !value.prefix.startsWith(`photos/${id}/`) || !isPhotoId(value.prefix.slice(`photos/${id}/`.length))) throw new Error('Invalid photo storage location.');
  return value;
}
export function uploadStorage(id: string): StorageLocation {
  const backend = process.env.PHOTO_STORAGE ?? 'local';
  if (backend === 'local') return storageLocation(id);
  if (backend !== 's3') throw new Error('Unknown PHOTO_STORAGE setting.');
  return storageLocation(id, { backend: 's3', bucket: process.env.S3_BUCKET ?? '', prefix: `photos/${id}/${randomUUID()}` });
}
let cached: { identity: string; client: S3Client } | undefined;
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
    requestHandler: new NodeHttpHandler({ connectionTimeout: 5000, requestTimeout: 30000 }), maxAttempts: 2,
  });
  cached = { identity, client };
  return client;
}
export class ObjectPhotoStore {
  constructor(private client = objectClient()) {}
  async put(location: Extract<StorageLocation, { backend: 's3' }>, original: Buffer, preview: Buffer) {
    // Every upload owns a unique prefix, so failed-write cleanup cannot remove
    // a previous original, even if the database later rejects a duplicate ID.
    await this.client.send(new PutObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/original`, Body: original, ContentType: originalType(original), CacheControl: 'private, no-store', IfNoneMatch: '*' }));
    try {
      await this.client.send(new PutObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/preview.jpg`, Body: preview, ContentType: 'image/jpeg', CacheControl: 'private, no-store', IfNoneMatch: '*' }));
    } catch (error) {
      await this.client.send(new DeleteObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/original` })).catch(() => {});
      throw error;
    }
  }
  async remove(location: Extract<StorageLocation, { backend: 's3' }>) {
    await Promise.all(['original', 'preview.jpg'].map(name => this.client.send(new DeleteObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/${name}` }))));
  }
  async head(location: Extract<StorageLocation, { backend: 's3' }>) {
    await this.client.send(new HeadObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/original` }));
  }
  async preview(location: Extract<StorageLocation, { backend: 's3' }>) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/preview.jpg` }));
    if (!result.Body) throw new Error('Preview unavailable.');
    return Buffer.from(await result.Body.transformToByteArray());
  }
  async original(location: Extract<StorageLocation, { backend: 's3' }>) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: location.bucket, Key: `${location.prefix}/original` }));
    if (!result.Body) throw new Error('Original unavailable.');
    return { body: result.Body.transformToWebStream(), size: result.ContentLength, type: result.ContentType === 'image/png' ? 'image/png' : 'image/jpeg' };
  }
}
export function originalType(bytes: Buffer) {
  return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : 'image/jpeg';
}
