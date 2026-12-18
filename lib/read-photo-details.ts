import 'server-only';
import { ExifTool } from 'exiftool-vendored';
import { execFile } from 'node:child_process';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { InputError } from './catalog-validation';
import { captureFields, hasTiffHeader, rawFormats, type CaptureDetails, type RawFormat } from './photo-metadata';
import { makePreview } from './photo-storage';

const readArgs = [
  ...captureFields.filter(([key]) => key !== 'OriginalFilename' && key !== 'Orientation').map(([key]) => '-' + key),
  '-FileType', '-RawImageCroppedSize', '-ImageSize', '-RawImageWidth', '-RawImageHeight', '-Orientation#',
  '-LensID', '-InternalSerialNumber', '-CameraOwnerName', '-ProfileDescription',
];
const orientationLabels = ['Horizontal', 'Mirrored horizontally', 'Rotated 180°', 'Mirrored vertically',
  'Transposed', 'Rotated 90° clockwise', 'Transverse', 'Rotated 90° anticlockwise'];
const runDecoder = promisify(execFile);
let renderingRaw = false;

export async function withPhotoFolder<T>(use: (folder: string) => Promise<T>) {
  const folder = await mkdtemp(join(tmpdir(), 'timurs-photo-'));
  try { return await use(folder); }
  finally { await rm(folder, { recursive: true, force: true }); }
}

function detailValue(value: unknown) {
  if (Array.isArray(value)) value = value.filter(item => typeof item === 'string' || typeof item === 'number').join(', ');
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
}

function captureDetails(tags: Record<string, unknown>, filename: string): CaptureDetails {
  const details: CaptureDetails = {};
  const values = {
    ...tags,
    LensModel: tags.LensModel ?? tags.LensID,
    SerialNumber: tags.SerialNumber ?? tags.InternalSerialNumber,
    OwnerName: tags.OwnerName ?? tags.CameraOwnerName,
    OriginalFilename: filename.split(/[\\/]/).at(-1),
    Orientation: orientationLabels[Number(tags.Orientation) - 1],
  };
  for (const [key] of captureFields) {
    const value = detailValue((values as Record<string, unknown>)[key]);
    if (value) details[key] = { value, visible: false };
  }
  return details;
}

function readImageTags(source: Buffer | string, args: string[]) {
  const read = (path: string) => withExifTool(tool => tool.readRaw(path, { readArgs: args }));
  if (typeof source === 'string') return read(source);
  return withPhotoFolder(async folder => {
    const path = join(folder, 'original');
    await writeFile(path, source, { mode: 0o600 });
    return read(path);
  });
}

export async function readImageDetails(source: Buffer | string, filename: string) {
  try {
    return captureDetails({ ...await readImageTags(source, readArgs) }, filename);
  } catch {
    // A preview-safe JPEG or PNG can still be listed if its optional tags are unreadable.
    return captureDetails({}, filename);
  }
}

function detectedRawFormat(fileType: unknown) {
  const name = typeof fileType === 'string' ? fileType.toLowerCase() : undefined;
  return rawFormats.find(format => format === name);
}

async function isTiffFile(source: Buffer | string) {
  if (typeof source !== 'string') return hasTiffHeader(source);
  const file = await open(source, 'r');
  try {
    const header = Buffer.alloc(4);
    const { bytesRead } = await file.read(header);
    return bytesRead === header.length && hasTiffHeader(header);
  } finally { await file.close(); }
}

export async function readTiffRawFormat(source: Buffer | string) {
  try {
    if (!await isTiffFile(source)) return undefined;
    const tags = await readImageTags(source, ['-FileType']);
    return detectedRawFormat(tags.FileType);
  } catch { return undefined; }
}

export function rawExtensionError(format: RawFormat) {
  return new InputError(`This file contains ${format.toUpperCase()} camera RAW data. Upload it with the .${format} filename extension.`);
}

async function withExifTool<T>(use: (tool: ExifTool) => Promise<T>) {
  const tool = new ExifTool({ maxProcs: 1, taskTimeoutMillis: 8_000, taskRetries: 0 });
  try { return await use(tool); }
  finally { await tool.end(); }
}

function rawDimensions(tags: Record<string, unknown>) {
  const pair = [tags.RawImageCroppedSize, tags.ImageSize].map(value => detailValue(value).match(/^(\d+)\s*[x ]\s*(\d+)$/i))
    .find(Boolean);
  const width = Number(tags.RawImageWidth) || Number(pair?.[1]);
  const height = Number(tags.RawImageHeight) || Number(pair?.[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || width * height > 500_000_000) return {};
  return Number(tags.Orientation) >= 5 && Number(tags.Orientation) <= 8
    ? { originalWidth: height, originalHeight: width } : { originalWidth: width, originalHeight: height };
}

async function renderRawPreview(path: string, folder: string) {
  if (renderingRaw) throw new InputError('Another RAW preview is being rendered. Wait for it to finish and retry this upload.');
  renderingRaw = true;
  try {
    const output = join(folder, 'rendered.jpg');
    const python = process.env.RAW_PREVIEW_PYTHON ?? 'python3';
    await runDecoder(python, ['-I', join(process.cwd(), 'scripts/render-raw-preview.py'), path, output], {
      timeout: 45_000, killSignal: 'SIGKILL', maxBuffer: 4096,
      env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' },
    });
    return await makePreview(output);
  } catch (error) {
    if (error instanceof InputError) throw error;
    const code = (error as { code?: string | number } | undefined)?.code;
    if (code === 'ENOENT' || code === 2) {
      throw new InputError('This RAW has no usable embedded JPEG and the RAW renderer is unavailable. Ask the developer to install the preview renderer.');
    }
    if (code === 3) throw new InputError('This RAW has no usable embedded JPEG and exceeds the renderer’s 80-megapixel sensor limit.');
    throw new InputError('This RAW has no usable embedded JPEG and could not be rendered. Check that the file is complete and the camera format is supported.');
  } finally { renderingRaw = false; }
}

export async function readRawDetails(path: string, folder: string, filename: string, expected: RawFormat) {
  const { tags, embedded } = await withExifTool(async tool => {
    const tags = { ...await tool.readRaw(path, { readArgs }) } as Record<string, unknown>;
    const format = detectedRawFormat(tags.FileType);
    if (!format) throw new InputError('The contents do not match a supported camera RAW format. Check the original file and try again.');
    if (format !== expected) throw rawExtensionError(format);

    for (const tag of ['JpgFromRaw', 'PreviewImage', 'OtherImage'] as const) {
      const image = join(folder, tag + '.jpg');
      try {
        await tool.extractBinaryTag(tag, path, image);
        const size = (await stat(image)).size;
        if (!size || size > 32 * 1024 * 1024) continue;
        const bytes = await readFile(image);
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8) continue;
        return { tags, embedded: await makePreview(bytes, { orientation: Number(tags.Orientation) }) };
      } catch { /* Other camera makers use different preview tags. */ }
    }
    return { tags, embedded: undefined };
  });
  return {
    processed: embedded ?? await renderRawPreview(path, folder),
    previewSource: embedded ? 'embedded' : 'rendered',
    format: expected, ...rawDimensions(tags), colourProfile: detailValue(tags.ProfileDescription) || null,
    capture: captureDetails(tags, filename),
  };
}
