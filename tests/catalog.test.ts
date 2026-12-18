import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { MIN_SALE_PRICE, parsePrice, photoFields, isPhotoId, uploadFile } from '../lib/catalog-validation';
import { fileFormatLabel, hasRawHeader, rawFilename, rawFormats, uploadFormat } from '../lib/photo-metadata';
import { rawMetadata } from '../lib/raw-metadata';
import { makePreview } from '../lib/photo-storage';
import { currencies } from '../lib/photos';

test('prices use exact minor units and reject ambiguous or invalid amounts', () => {
  assert.equal(parsePrice('0.29'), 29);
  assert.equal(parsePrice('15.5'), 1550);
  assert.equal(parsePrice('999999.99'), 99999999);
  for (const value of ['', '0', '-1', '1.001', '1e2', '1,50', 'Infinity', '1000000', null]) assert.throws(() => parsePrice(value));
});
test('all currencies and both licences are required; text is bounded', () => {
  const data = new FormData();
  data.set('title', '  Test photo  '); data.set('collection', 'Coast'); data.set('description', 'A test photo.');
  for (const currency of currencies) for (const kind of ['personal', 'commercial']) data.set(`${currency}-${kind}`, '12.34');
  assert.equal(photoFields(data).title, 'Test photo');
  data.delete('USD-commercial'); assert.throws(() => photoFields(data));
  data.set('USD-commercial', '1'); data.set('title', 'x'.repeat(121)); assert.throws(() => photoFields(data));
});
test('each licence price must meet its currency floor', () => {
  const data = new FormData();
  data.set('title', 'Price floor'); data.set('collection', 'Tests'); data.set('description', 'Disposable form');
  for (const currency of currencies) for (const kind of ['personal', 'commercial']) {
    data.set(`${currency}-${kind}`, (MIN_SALE_PRICE[currency] / 100).toFixed(2));
  }
  for (const currency of currencies) {
    assert.equal(photoFields(data).prices[currency].personal, MIN_SALE_PRICE[currency]);
    data.set(`${currency}-commercial`, ((MIN_SALE_PRICE[currency] - 1) / 100).toFixed(2));
    assert.throws(() => photoFields(data), new RegExp(`Commercial \\(${currency}\\): enter at least`));
    data.set(`${currency}-commercial`, (MIN_SALE_PRICE[currency] / 100).toFixed(2));
  }
});
test('file identifiers cannot contain paths', () => {
  assert.equal(isPhotoId('02f63074-2c30-42ae-bf91-1b82d4361256'), true);
  for (const value of ['../original', '/etc/passwd', 'quiet-tide', '02f63074-2c30-42ae-bf91-1b82d4361256/../']) assert.equal(isPhotoId(value), false);
});
test('JPEG names accept either case and complete RAW container signatures trigger inspection', () => {
  for (const name of ['camera.jpg', 'camera.JPEG', 'camera.JpEg']) assert.equal(uploadFormat(name), 'jpeg');
  for (const header of ['II*\0', 'MM\0*', 'IIRO', 'IIRS', 'MMOR', 'MMSR', 'IIU\0', 'MM\0U', 'FUJIFILM', '\0\0\0\x18ftypcrx ']) {
    assert.equal(hasRawHeader(Buffer.from(header)), true);
    assert.equal(hasRawHeader(Buffer.from(header.slice(0, -1))), false);
  }
  for (const header of [[0xff, 0xd8, 0xff, 0xe1], [0x89, 0x50, 0x4e, 0x47], [0x49, 0x49, 0, 42]]) {
    assert.equal(hasRawHeader(Uint8Array.from(header)), false);
  }
  assert.equal(hasRawHeader(Buffer.from('\0\0\0\x18ftypheic')), false);
  assert.equal(hasRawHeader(Buffer.from('\xff\xd8\xff\xe1ftypcrx ', 'latin1')), false);
});
test('labels use the download extension and corrected names stay private, bounded and unambiguous', () => {
  assert.equal(fileFormatLabel('jpeg'), 'JPEG (.jpg)');
  assert.equal(fileFormatLabel('png'), 'PNG (.png)');
  for (const format of rawFormats) {
    assert.equal(fileFormatLabel(format), format.toUpperCase() + ' (.' + format + ')');
    assert.equal(rawFilename('folder/camera.v1.' + format + '.JPEG', format), 'camera.v1.' + format);
    assert.equal(rawFilename('a'.repeat(230) + '.JPG', format), 'a'.repeat(196) + '.' + format);
    assert.equal(rawFilename('a'.repeat(195) + '📷.JPG', format), 'a'.repeat(195) + '.' + format);
  }
});
test('RAW specifications come from the sensor directory and follow the file orientation', () => {
  const thumbnail = {
    'File:FileType': 'NEF', 'IFD0:ImageWidth': 160, 'IFD0:ImageHeight': 120, 'IFD0:SubfileType': 1,
    'IFD0:Compression': 'Uncompressed', 'IFD0:BitsPerSample': '8 8 8', 'IFD0:Orientation': 6,
    'Composite:ImageSize': '160x120', 'ICC_Profile:ProfileDescription': 'JPEG preview profile', 'Nikon:ColorSpace': 'sRGB',
  };
  const raw = rawMetadata({ ...thumbnail, 'SubIFD1:ImageWidth': 6064, 'SubIFD1:ImageHeight': 4040,
    'SubIFD1:PhotometricInterpretation': 32803, 'SubIFD1:BitsPerSample': 14, 'SubIFD1:Compression': 'Nikon NEF Compressed' });
  assert.deepEqual([raw?.originalWidth, raw?.originalHeight], [4040, 6064]);
  assert.equal(raw?.capture.BitsPerSample, 14);
  assert.equal(raw?.capture.Compression, 'Nikon NEF Compressed');
  assert.equal(raw?.capture.ColorSpace, undefined);
  assert.equal(raw?.capture.ProfileDescription, undefined);
  const missing = rawMetadata(thumbnail);
  assert.equal(missing?.originalWidth, undefined);
  assert.equal(missing?.originalHeight, undefined);
  assert.equal(missing?.capture.BitsPerSample, undefined);
  assert.equal(missing?.capture.Compression, undefined);
});
test('a generic TIFF, camera name, metadata label or JPEG preview alone cannot select a RAW format', () => {
  const tiff = { 'File:FileType': 'TIFF', 'IFD0:Make': 'SONY', 'IFD0:Model': 'ILCE-1', 'XMP:FileType': 'ARW' };
  const sensor = { 'SubIFD:PhotometricInterpretation': 32803, 'SubIFD:SonyRawFileType': 'Sony Uncompressed 14-bit RAW' };
  assert.equal(rawMetadata(tiff), undefined);
  assert.equal(rawMetadata({ ...tiff, ...sensor, 'SubIFD:SubfileType': 1 }), undefined);
  assert.equal(rawMetadata({ ...tiff, ...sensor })?.format, 'arw');
  assert.equal(rawMetadata({ ...tiff, ...sensor, 'File:FileType': 'JPEG' }), undefined);
  assert.equal(rawMetadata({ ...tiff, ...sensor, 'File:FileType': 'CRM' }), undefined);
  assert.equal(rawMetadata({ ...tiff, ...sensor, 'File:FileType': 'ARW', 'ExifTool:Error': 'Incomplete file' }), undefined);
});
test('preview is resized, watermarked, metadata stripped; original buffer is unchanged', async () => {
  const input = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#497c8e' } }).jpeg().withMetadata({ exif: { IFD0: { Artist: 'Private artist metadata' } } }).toBuffer();
  const before = Buffer.from(input);
  const result = await makePreview(input);
  assert.deepEqual(input, before);
  assert.equal(result.width, 1600); assert.equal(result.height, 800);
  assert.equal(result.originalWidth, 2400); assert.equal(result.originalHeight, 1200);
  assert.equal(result.format, 'jpeg'); assert.equal(result.byteLength, before.length);
  assert.equal(result.colourProfile, 'sRGB');
  const meta = await sharp(result.preview).metadata();
  assert.equal(meta.format, 'jpeg'); assert.equal(meta.exif, undefined);
  const raw = await sharp(result.preview).raw().toBuffer();
  // A flat-colour input must gain contrast from the burned-in watermark.
  let min = 255, max = 0;
  for (let index = 0; index < raw.length; index += 3) { min = Math.min(min, raw[index]); max = Math.max(max, raw[index]); }
  assert.ok(max - min > 60);
});
test('SVG, corrupt input, and excessive decoded dimensions are rejected', async () => {
  await assert.rejects(makePreview(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>')));
  await assert.rejects(makePreview(Buffer.from('not an image')));
  const huge = await sharp({ create: { width: 8000, height: 7000, channels: 3, background: 'white' } }).png().toBuffer();
  await assert.rejects(makePreview(huge));
});

test('images too small or narrow for a readable watermark are rejected', async () => {
  for (const [width, height] of [[20, 20], [10, 1600], [1600, 10], [180, 180], [1000, 10000]]) {
    const input = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
    await assert.rejects(makePreview(input), /too small or narrow/i, `${width}×${height} should be rejected`);
  }
});

test('smallest accepted landscape and portrait previews have visible watermarks', async () => {
  for (const [width, height] of [[360, 180], [180, 360]]) {
    const input = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
    const result = await makePreview(input);
    assert.equal(result.width, width); assert.equal(result.height, height);
    const raw = await sharp(result.preview).raw().toBuffer();
    assert.ok(raw.some(value => value < 220), 'Watermark must change the white image');
  }
});

test('file validation accepts exactly 50 MiB and rejects empty, missing, or larger files', () => {
  const file = new File([new Uint8Array(50 * 1024 * 1024)], 'boundary.jpg');
  assert.equal(uploadFile(file), file);
  for (const value of [null, 'not a file', new File([], 'empty.jpg'), new File([new Uint8Array(50 * 1024 * 1024 + 1)], 'too-large.jpg')]) {
    assert.throws(() => uploadFile(value), /up to 50 MiB/);
  }
});
