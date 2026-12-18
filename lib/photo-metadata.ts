import { InputError } from './catalog-validation';
import { aspectRatio, downloadSize, type Photo } from './photos';

export const rawFormats = ['arw', 'cr2', 'cr3', 'dng', 'nef', 'nrw', 'orf', 'pef', 'raf', 'rw2', 'srw', 'iiq'] as const;
export type RawFormat = typeof rawFormats[number];
export type UploadFormat = 'jpeg' | 'png' | RawFormat;

export function rawFormat(name: string): RawFormat | undefined {
  const ext = name.split('.').at(-1)?.toLowerCase();
  return name.includes('.') ? rawFormats.find(format => format === ext) : undefined;
}

export function uploadFormat(name: string): UploadFormat | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'jpeg';
  if (extension === 'png') return 'png';
  return rawFormat(name);
}

// A routing hint only. The server independently checks the stored bytes and the RAW metadata.
export const rawHeaderLength = 12;
export function hasRawHeader(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return false;
  const header = String.fromCharCode(...bytes.subarray(0, rawHeaderLength));
  return ['II*\x00', 'MM\x00*', 'IIRO', 'IIRS', 'MMOR', 'MMSR', 'IIU\x00', 'MM\x00U', 'FUJIFILM']
    .some(signature => header.startsWith(signature)) || header.slice(4) === 'ftypcrx ';
}

export function downloadExtension(format: UploadFormat) {
  return format === 'jpeg' ? 'jpg' : format;
}

export function fileFormatLabel(format: UploadFormat) {
  return `${format.toUpperCase()} (.${downloadExtension(format)})`;
}

// Keep the private stem, including dots, and reserve space for the verified RAW suffix.
export function rawFilename(filename: string, format: RawFormat) {
  const stem = filename.split(/[\\/]/).at(-1)!.replace(/\.[^.]+$/, '');
  const suffix = '.' + format;
  const base = stem.toLowerCase().endsWith(suffix) ? stem.slice(0, -suffix.length) : stem;
  // Avoid cutting a Unicode character in half at the editor's length limit.
  const bounded = base.slice(0, 200 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  return (bounded || 'original') + suffix;
}

export const captureFields = [
  ['Make', 'Camera maker'], ['Model', 'Camera model'], ['LensModel', 'Lens'],
  ['FocalLength', 'Focal length'], ['FocalLengthIn35mmFormat', '35 mm equivalent'],
  ['FNumber', 'Aperture'], ['ExposureTime', 'Shutter speed'], ['ISO', 'ISO'],
  ['ExposureCompensation', 'Exposure compensation'], ['ExposureProgram', 'Exposure programme'],
  ['ExposureMode', 'Exposure mode'], ['MeteringMode', 'Metering mode'], ['Flash', 'Flash'],
  ['WhiteBalance', 'White balance'], ['DateTimeOriginal', 'Capture date and time'],
  ['OffsetTimeOriginal', 'Capture time zone'], ['Orientation', 'Orientation'],
  ['BitsPerSample', 'Bit depth'], ['Compression', 'Compression'], ['ColorSpace', 'Colour space'],
  ['Software', 'Processing software'], ['Artist', 'Photographer'], ['Copyright', 'Copyright'],
  ['City', 'City'], ['State', 'Region'], ['Country', 'Country'],
  ['GPSPosition', 'GPS coordinates'], ['SerialNumber', 'Camera serial number'],
  ['LensSerialNumber', 'Lens serial number'], ['OwnerName', 'Camera owner'], ['OriginalFilename', 'Original filename'],
] as const;
type CaptureField = typeof captureFields[number][0];
export type CaptureDetails = Partial<Record<CaptureField, { value: string; visible: boolean }>>;

export function captureDetailsFromForm(form: FormData): CaptureDetails | null {
  if (!form.has('editCaptureDetails')) return null;
  const details: CaptureDetails = {};
  for (const [key, label] of captureFields) {
    const value = form.get('capture-' + key);
    if (typeof value !== 'string' || value.trim().length > 200) throw new InputError(label + ' must be at most 200 characters.');
    if (value.trim()) details[key] = { value: value.trim(), visible: form.get('show-' + key) === '1' };
  }
  return details;
}

const originalSpecKeys = ['dimensions', 'format', 'size', 'aspect', 'profile'] as const;
export type OriginalSpec = typeof originalSpecKeys[number];

export function hiddenOriginalSpecsFromForm(form: FormData): OriginalSpec[] | null {
  if (!form.has('editOriginalSpecs')) return null;
  return originalSpecKeys.filter(key => form.get('hide-original-' + key) === '1');
}

const pixelFormat = new Intl.NumberFormat('en-GB');
export function originalSpecs(photo: Photo): { key: OriginalSpec; label: string; value: string }[] {
  const dimensions = photo.originalDimensions;
  const rows: ReturnType<typeof originalSpecs> = [];
  if (dimensions) {
    rows.push({ key: 'dimensions', label: 'Original dimensions', value: `${pixelFormat.format(dimensions.width)} × ${pixelFormat.format(dimensions.height)} px` });
  }
  if (photo.originalFormat) rows.push({ key: 'format', label: 'File format', value: fileFormatLabel(photo.originalFormat) });
  if (photo.originalBytes) rows.push({ key: 'size', label: 'Download size', value: downloadSize(photo.originalBytes) });
  if (dimensions) rows.push({ key: 'aspect', label: 'Aspect ratio', value: aspectRatio(dimensions) });
  if (photo.originalColourProfile) rows.push({ key: 'profile', label: 'Colour profile', value: photo.originalColourProfile });
  return rows;
}
