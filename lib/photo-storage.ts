import { previewFilename, previewSizes, previewWidths, type PreviewSize, type PreviewVariants } from './responsive-previews';
import sharp from 'sharp';
import { mkdir, writeFile, rm, readFile, open, stat, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { LOCAL_STORAGE, storageLocation, ObjectPhotoStore, originalType, type StorageLocation, type StagedPhotoObject } from './object-storage';
import path from 'node:path';
import { isPhotoId, InputError } from './catalog-validation';
import { MIN_PREVIEW_SHORT_EDGE, MIN_PREVIEW_LONG_EDGE } from './upload-limits';
import { colourProfileName } from './colour-profile';
import type { OriginalRange } from './download-range';
const root = path.join(process.cwd(), '.local-data', 'photos');
function directory(id: string) {
  if (!isPhotoId(id)) throw new InputError('Invalid photo identifier.');
  return path.join(root, id);
}
export async function makePreview(source: Buffer | string, raw?: { orientation: number }) {
  let image = sharp(source, { limitInputPixels: raw ? 160_000_000 : 50_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  const format = meta.format;
  if ((format !== 'jpeg' && format !== 'png') || (meta.pages ?? 1) !== 1) throw new InputError('Upload a single JPEG or PNG image.');
  if (!raw || meta.orientation && meta.orientation !== 1) image = image.rotate();
  else {
    const orientation = raw.orientation;
    if (orientation === 2 || orientation === 7) image = image.flop();
    if (orientation === 4 || orientation === 5) image = image.flip();
    if (orientation === 3) image = image.rotate(180);
    if (orientation === 5 || orientation === 6 || orientation === 7) image = image.rotate(90);
    if (orientation === 8) image = image.rotate(270);
  }
  const resized = await image.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const { width, height } = resized.info;
  if (Math.min(width, height) < MIN_PREVIEW_SHORT_EDGE || Math.max(width, height) < MIN_PREVIEW_LONG_EDGE) {
    throw new InputError('This image is too small or narrow for a readable watermark. Its resized preview must have a short side of at least 180 pixels and a long side of at least 360 pixels.');
  }
  // One watermark covers the image at any size; larger previews receive a tiled mark.
  const tileWidth = Math.min(360, width), tileHeight = Math.min(180, height);
  const watermark = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tileWidth}" height="${tileHeight}" viewBox="0 0 360 180"><text x="180" y="100" text-anchor="middle" font-family="sans-serif" font-size="29" font-weight="bold" fill="white" stroke="black" stroke-width=".6" opacity=".65" transform="rotate(-20 180 90)">TIMURS · PREVIEW</text></svg>`);
  const preview = await sharp(resized.data).composite([{ input: watermark, tile: true }]).jpeg({ quality: 82 }).toBuffer();
  const variants: PreviewVariants = {};
  for (const candidate of previewWidths(width, height)) {
    variants[candidate.size] = await sharp(preview).resize({ width: candidate.width }).jpeg({ quality: 78 }).toBuffer();
  }
  return { preview, variants, width, height, originalWidth: meta.autoOrient.width, originalHeight: meta.autoOrient.height,
    format, byteLength: typeof source === 'string' ? (await stat(source)).size : source.length, colourProfile: colourProfileName(meta.icc) };
}
export async function storePhoto(id: string, original: Buffer | StagedPhotoObject, preview: Buffer, location: StorageLocation = LOCAL_STORAGE, variants: PreviewVariants = {}) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().put(location, original, preview, variants);
  if (!Buffer.isBuffer(original)) throw new Error('Direct uploads require private S3 storage.');
  const folder = directory(id);
  await mkdir(root, { recursive: true, mode: 0o700 });
  // Claim a new directory atomically. If it already exists, fail outside the
  // cleanup block so an existing original can never be removed by this write.
  await mkdir(folder, { mode: 0o700 });
  try {
    await writeFile(path.join(folder, 'original'), original, { flag: 'wx', mode: 0o600 });
    await writeFile(path.join(folder, previewFilename()), preview, { flag: 'wx', mode: 0o600 });
    for (const size of previewSizes) {
      const bytes = variants[size];
      if (bytes) await writeFile(path.join(folder, previewFilename(size)), bytes, { flag: 'wx', mode: 0o600 });
    }
  } catch (error) { await removePhoto(id); throw error; }
}
export async function removePhoto(id: string, location: StorageLocation = LOCAL_STORAGE, sizes: readonly PreviewSize[] = []) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().remove(location, sizes);
  await rm(directory(id), { recursive: true, force: true });
}
export async function planPermanentPhotoRemoval(id: string, location: StorageLocation, sizes: readonly PreviewSize[]) {
  storageLocation(id, location);
  if (location.backend === 'local') return () => removePhoto(id, location, sizes);
  const store = new ObjectPhotoStore();
  const versions = await store.versionsForRemoval(location);
  return () => versions ? store.removeVersions(location, versions) : store.remove(location, sizes);
}
export async function readPreview(id: string, location: StorageLocation = LOCAL_STORAGE, size?: PreviewSize) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().preview(location, size);
  return readFile(path.join(directory(id), previewFilename(size)));
}
export async function assertOriginal(id: string, location: StorageLocation = LOCAL_STORAGE) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().head(location);
  await assertFile(path.join(directory(id), 'original'));
}
async function assertFile(file: string) {
  const info = await stat(file);
  if (!info.isFile() || !info.size) throw new Error('Photo asset is empty or invalid.');
}
export async function assertPhotoAssets(id: string, location: StorageLocation, sizes: readonly PreviewSize[]) {
  storageLocation(id, location);
  const names = ['original', previewFilename(), ...sizes.map(previewFilename)];
  if (location.backend === 's3') {
    const store = new ObjectPhotoStore();
    await Promise.all(names.map(name => store.head(location, name)));
  } else {
    const folder = directory(id);
    await Promise.all(names.map(name => assertFile(path.join(folder, name))));
  }
}
async function localOriginalInfo(handle: FileHandle) {
  const file = await handle.stat({ bigint: true });
  const size = Number(file.size);
  if (!file.isFile() || size <= 0 || !Number.isSafeInteger(size)) throw new Error('Original unavailable.');
  const prefix = Buffer.alloc(8);
  await handle.read(prefix, 0, 8, 0);
  // Files are written once by the catalogue. A replaced or modified file gets a different validator.
  const identity = [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('/');
  const etag = `"${createHash('sha256').update(identity).digest('base64url')}"`;
  return { size, type: originalType(prefix), etag };
}
export async function originalInfo(id: string, location: StorageLocation) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().head(location);
  const handle = await open(path.join(directory(id), 'original'), 'r');
  try { return await localOriginalInfo(handle); }
  finally { await handle.close(); }
}
export async function readOriginal(id: string, location: StorageLocation = LOCAL_STORAGE, range?: OriginalRange) {
  storageLocation(id, location);
  if (location.backend === 's3') return new ObjectPhotoStore().original(location, range);
  const handle = await open(path.join(directory(id), 'original'), 'r');
  try {
    const info = await localOriginalInfo(handle);
    if (range && (range.total !== info.size || range.etag !== info.etag)) throw new Error('Original changed before reading the range.');
    const stream = handle.createReadStream(range ? { start: range.start, end: range.end } : { start: 0 });
    return { ...info, body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, size: range ? range.end - range.start + 1 : info.size };
  } catch (error) { await handle.close(); throw error; }
}
