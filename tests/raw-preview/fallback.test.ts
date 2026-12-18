import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { readRawDetails, withPhotoFolder } from '../../lib/read-photo-details';

function sensorOnlyDng() {
  const width = 1200, height = 800;
  const pixels = Buffer.alloc(width * height * 2);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      pixels.writeUInt16LE(512 + (3 * row + column) % 2700, (row * width + column) * 2);
    }
  }

  const ushort = (value: number) => { const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return bytes; };
  const ulong = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
  const rational = (values: number[]) => Buffer.concat(values.map(value => Buffer.concat([ulong(value), ulong(1)])));
  const ascii = (value: string) => Buffer.from(value + '\0');
  const stripOffset = ulong(0);
  // One uncompressed CFA sensor strip and a minimal set of DNG tags. There are no JPEG preview directories.
  const tags: [id: number, type: number, count: number, value: Buffer][] = [
    [254, 4, 1, ulong(0)], [256, 4, 1, ulong(width)], [257, 4, 1, ulong(height)], [258, 3, 1, ushort(16)],
    [259, 3, 1, ushort(1)], [262, 3, 1, ushort(32803)], [271, 2, 10, ascii('Synthetic')],
    [272, 2, 9, ascii('Test CFA')], [273, 4, 1, stripOffset], [277, 3, 1, ushort(1)],
    [278, 4, 1, ulong(height)], [279, 4, 1, ulong(pixels.length)], [284, 3, 1, ushort(1)],
    [33421, 3, 2, Buffer.concat([ushort(2), ushort(2)])], [33422, 1, 4, Buffer.from([0, 1, 1, 2])],
    [50706, 1, 4, Buffer.from([1, 4, 0, 0])], [50707, 1, 4, Buffer.from([1, 1, 0, 0])],
    [50708, 2, 19, ascii('Synthetic Test CFA')], [50714, 3, 1, ushort(0)], [50717, 4, 1, ulong(4095)],
    [50721, 10, 9, rational([1, 0, 0, 0, 1, 0, 0, 0, 1])], [50728, 5, 3, rational([1, 1, 1])],
    [50778, 3, 1, ushort(21)],
  ];
  const header = Buffer.alloc(8 + 2 + tags.length * 12 + 4);
  header.write('II');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(8, 4);
  header.writeUInt16LE(tags.length, 8);
  const extra: Buffer[] = [];
  let offset = header.length;
  stripOffset.writeUInt32LE(offset + tags.reduce((size, [, , , value]) => size + (value.length > 4 ? value.length + value.length % 2 : 0), 0));
  for (const [index, [id, type, count, value]] of tags.entries()) {
    const entry = 10 + 12 * index;
    header.writeUInt16LE(id, entry);
    header.writeUInt16LE(type, entry + 2);
    header.writeUInt32LE(count, entry + 4);
    if (value.length <= 4) value.copy(header, entry + 8);
    else {
      header.writeUInt32LE(offset, entry + 8);
      extra.push(value, Buffer.alloc(value.length % 2));
      offset += value.length + value.length % 2;
    }
  }
  return Buffer.concat([header, ...extra, pixels]);
}

for (const [name, format] of [['sensor-only.dng', 'dng'], ['sensor-only.jpeg', 'auto']] as const) {
  test(`${name} with only sensor data goes through the installed renderer and creates a JPEG preview`, async () => {
    await withPhotoFolder(async folder => {
      const original = join(folder, format === 'auto' ? 'original' : name);
      await writeFile(original, sensorOnlyDng());
      const details = await readRawDetails(original, folder, name, format);
      assert.equal(details.format, 'dng');
      assert.equal(details.capture.OriginalFilename?.value, 'sensor-only.dng');
      assert.equal(details.previewSource, 'rendered');
      assert.deepEqual([details.originalWidth, details.originalHeight], [1200, 800]);
      const preview = await sharp(details.processed.preview).metadata();
      assert.equal(preview.format, 'jpeg');
      assert.deepEqual([preview.width, preview.height], [600, 400]);
      assert.equal(preview.exif, undefined);
    });
  });
}
