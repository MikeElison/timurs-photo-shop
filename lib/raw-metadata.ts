import { rawFormats, type RawFormat } from './photo-metadata';

type Tags = Record<string, unknown>;

// Keep the image directories separate. A RAW may contain several JPEGs, each
// with its own size, compression, bit depth and colour profile.
export const rawTagArgs = [
  '-G1', '-a', '-FileType', '-Make', '-Model', '-ImageWidth', '-ImageHeight',
  '-SubfileType#', '-PhotometricInterpretation#', '-Compression', '-BitsPerSample',
  '-RawImageWidth', '-RawImageHeight', '-RawImageCroppedSize', '-RawImageFullSize',
  '-SensorWidth', '-SensorHeight', '-ExifImageWidth', '-ExifImageHeight',
  '-SonyRawFileType', '-SonyRawImageSize', '-NEFLinearizationTable', '-RawFormat',
];

function sensorDirectory(groups: Map<string, Tags>) {
  const directories = [...groups].filter(([name, tags]) =>
    /^(?:Sub)?IFD\d*$/.test(name) && Number(tags.SubfileType ?? 0) === 0);
  const sensor = directories.find(([, tags]) => [32803, 34892].includes(Number(tags.PhotometricInterpretation)));
  if (sensor) return sensor[1];
  // Some cameras omit the colour filter tag. Never borrow a thumbnail's fields.
  return directories.find(([, tags]) => /\b(?:ARW|NEF|SRW|PEF) Compressed/.test(String(tags.Compression)))?.[1]
    ?? directories.find(([, tags]) => Number(tags.SubfileType) === 0 && Number(tags.BitsPerSample) > 8)?.[1];
}

function identify(groups: Map<string, Tags>, sensor: Tags | undefined): RawFormat | undefined {
  const type = String(groups.get('File')?.FileType).toLowerCase();
  const main = groups.get('IFD0');
  const maker = String(main?.Make).toUpperCase();
  // Uncompressed camera files can be reported as plain TIFF without their
  // usual suffix. Require a sensor directory and camera-specific evidence.
  if ((type === 'tiff' || type === 'nef') && sensor && /^NIKON\b/.test(maker)
    && /^COOLPIX\b/i.test(String(main?.Model)) && main?.Compression === 'JPEG (old-style)'
    && !groups.get('Nikon')?.NEFLinearizationTable) return 'nrw';
  if (type === 'tiff' && sensor) {
    if (maker === 'SONY' && (main?.SonyRawFileType || main?.SonyRawImageSize || sensor.SonyRawFileType || sensor.SonyRawImageSize)) return 'arw';
    if (maker === 'SAMSUNG' && sensor.Compression === 'Samsung SRW Compressed 2') return 'srw';
  }
  return rawFormats.find(format => format === type);
}

function dimensions(format: RawFormat, groups: Map<string, Tags>, sensor: Tags | undefined) {
  const main = groups.get('IFD0');
  const exif = groups.get('ExifIFD');
  if (format === 'raf') {
    const fuji = groups.get('FujiIFD');
    if (fuji?.RawImageWidth && fuji.RawImageHeight) return [fuji.RawImageWidth, fuji.RawImageHeight];
    const raf = groups.get('RAF');
    const size = String(raf?.RawImageCroppedSize ?? groups.get('RAF2')?.RawImageFullSize).match(/^(\d+)[x ](\d+)$/i);
    return [size?.[1], size?.[2]];
  }
  if (format === 'rw2') return [main?.SensorWidth, main?.SensorHeight];
  if (format === 'iiq') {
    const phaseOne = groups.get('PhaseOne');
    if (phaseOne?.ImageWidth && phaseOne.ImageHeight) return [phaseOne.ImageWidth, phaseOne.ImageHeight];
  }
  if (['cr2', 'cr3', 'iiq'].includes(format) && exif?.ExifImageWidth && exif.ExifImageHeight) {
    return [exif.ExifImageWidth, exif.ExifImageHeight];
  }
  if (sensor) return [sensor.ImageWidth, sensor.ImageHeight];
  // DNG can store the full image directly in IFD0 with no SubfileType.
  if (format === 'dng' && main && Number(main.SubfileType ?? 0) === 0 && main.PhotometricInterpretation === undefined
    && !String(main.Compression).startsWith('JPEG')) return [main.ImageWidth, main.ImageHeight];
  return [];
}

export function rawMetadata(grouped: Tags) {
  if (grouped['ExifTool:Error']) return undefined;
  const groups = new Map<string, Tags>();
  const capture: Tags = Object.create(null);
  for (const [key, value] of Object.entries(grouped)) {
    const [group, tag] = key.split(':');
    if (!tag || !/^[A-Za-z0-9]+$/.test(tag)) continue;
    if (!groups.has(group)) groups.set(group, Object.create(null));
    groups.get(group)![tag] = value;
    if (!/^(?:Thumbnail|Preview|SubIFD|IFD[1-9]|Track|ICC_Profile)/.test(group)) capture[tag] ??= value;
  }
  const sensor = sensorDirectory(groups);
  const format = identify(groups, sensor);
  if (!format) return undefined;
  const [w, h] = dimensions(format, groups, sensor);
  const width = Number(w), height = Number(h);
  const known = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= 500_000_000;
  const rotate = Number(capture.Orientation) >= 5 && Number(capture.Orientation) <= 8;
  // Colour settings and ICC profiles of embedded JPEGs do not describe the RAW file.
  capture.BitsPerSample = sensor?.BitsPerSample;
  capture.Compression = sensor?.Compression ?? groups.get('PhaseOne')?.RawFormat;
  capture.ColorSpace = sensor?.ColorSpace;
  return {
    format, capture,
    originalWidth: known ? (rotate ? height : width) : undefined,
    originalHeight: known ? (rotate ? width : height) : undefined,
  };
}
