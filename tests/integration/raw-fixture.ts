import sharp from 'sharp';
import type { RawFormat } from '../../lib/photo-metadata';

// Minimal camera containers for the real ExifTool reader. They carry a small
// JPEG, not decodable sensor pixels. The sensor-only suite tests that path.
type Entry = [id: number, type: number, count: number, value: number];
function directory(buffer: Buffer, offset: number, entries: Entry[], next = 0) {
  buffer.writeUInt16LE(entries.length, offset);
  for (const [id, type, count, value] of entries.sort(([a], [b]) => a - b)) {
    buffer.writeUInt16LE(id, offset + 2);
    buffer.writeUInt16LE(type, offset + 4);
    buffer.writeUInt32LE(count, offset + 6);
    buffer.writeUInt32LE(value, offset + 10);
    offset += 12;
  }
  buffer.writeUInt32LE(next, offset + 2);
}

function atom(type: string, ...parts: Buffer[]) {
  const box = Buffer.concat([Buffer.alloc(8), ...parts]);
  box.writeUInt32BE(box.length);
  box.write(type, 4);
  return box;
}

function canon(jpeg: Buffer) {
  const exif = Buffer.alloc(38);
  exif.write('II*\0');
  exif.writeUInt32LE(8, 4);
  directory(exif, 8, [[40962, 4, 1, 6000], [40963, 4, 1, 4000]]);
  const metadata = atom('uuid', Buffer.from('85c0b687820f11e08111f4ce462b6a48', 'hex'),
    atom('CNCV', Buffer.from('CanonCR3_001\0')), atom('CMT2', exif));
  const preview = atom('uuid', Buffer.from('eaf42b5e1c984b88b9fbb7dc406e4d16', 'hex'), Buffer.alloc(32), jpeg);
  return Buffer.concat([atom('ftyp', Buffer.from('crx \0\0\0\0crx isom')), atom('moov', metadata), preview]);
}

function fuji(jpeg: Buffer) {
  const header = Buffer.alloc(160);
  header.write('FUJIFILMCCD-RAW ');
  header.writeUInt32BE(header.length, 84);
  header.writeUInt32BE(jpeg.length, 88);
  header.writeUInt32BE(144, 92);
  header.writeUInt32BE(12, 96);
  header.writeUInt32BE(1, 144);
  header.writeUInt16BE(0x111, 148);
  header.writeUInt16BE(4, 150);
  header.writeUInt16BE(4000, 152);
  header.writeUInt16BE(6000, 154);
  return Buffer.concat([header, jpeg]);
}

export async function rawFixture(format: RawFormat | 'tiff' = 'dng') {
  const jpeg = await sharp({ create: { width: 600, height: 400, channels: 3, background: 'teal' } }).jpeg().toBuffer();
  if (format === 'cr3') return { jpeg, raw: canon(jpeg) };
  if (format === 'raf') return { jpeg, raw: fuji(jpeg) };
  const header = Buffer.alloc(format === 'iiq' ? 1_001_024 : 1024);
  const start = format === 'rw2' ? 24 : format === 'cr2' ? 16 : 8;
  header.write(format === 'rw2' ? 'IIU\0' : format === 'orf' ? 'IIRO' : 'II*\0');
  header.writeUInt32LE(start, 4);
  if (format === 'cr2') header.write('CR\x02\0', 8);
  if (format === 'rw2') {
    Buffer.from('88e774d8f8251d4d947a6e77822b5d6a', 'hex').copy(header, 8);
    directory(header, start, [[2, 3, 1, 6000], [3, 3, 1, 4000], [46, 7, jpeg.length, header.length]]);
    return { jpeg, raw: Buffer.concat([header, jpeg]) };
  }
  const compression = { arw: 32767, cr2: 1, dng: 1, iiq: 1, nef: 34713, nrw: 1, orf: 1, pef: 65535, srw: 32770, tiff: 1 }[format];
  const sensor: Entry[] = [[254, 4, 1, 0], [256, 4, 1, 6000], [257, 4, 1, 4000], [258, 3, 1, 14],
    [259, 3, 1, compression], [262, 3, 1, 32803]];
  const preview: Entry[] = [[254, 4, 1, 1], [256, 4, 1, 600], [257, 4, 1, 400], [258, 3, 1, 8],
    [259, 3, 1, 6], [513, 4, 1, header.length], [514, 4, 1, jpeg.length]];
  if (format === 'nrw') {
    header.write('NIKON\0', 512);
    header.write('COOLPIX P7000\0', 544);
    directory(header, start, [...preview, [271, 2, 6, 512], [272, 2, 14, 544], [330, 4, 1, 256]]);
    directory(header, 256, sensor, 384);
    directory(header, 384, preview);
  } else {
    if (format === 'dng') sensor.push([271, 2, 4, 0x00535454], [50706, 1, 4, 0x00000401]);
    if (format === 'nef' || format === 'tiff') {
      header.write('NIKON\0', 512);
      sensor.push([271, 2, 6, 512]);
    }
    if (format === 'iiq') {
      sensor.push([34665, 4, 1, 512]);
      directory(header, 512, [[37500, 7, header.length - 768, 768]]);
      header.write('IIIITwaR', 768);
      header.writeUInt32LE(12, 776);
      header.writeUInt32LE(2, 780);
      for (const [offset, tag, value] of [[788, 268, 6000], [804, 269, 4000]]) {
        [tag, 4, 4, value].forEach((n, i) => header.writeUInt32LE(n, offset + 4 * i));
      }
    }
    directory(header, start, [...sensor, [330, 4, 1, 256]]);
    directory(header, 256, preview);
  }
  return { jpeg, raw: Buffer.concat([header, jpeg]) };
}
