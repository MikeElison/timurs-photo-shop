const descriptions: [RegExp, string][] = [
  [/^srgb(?: iec61966-2[.-]1)?$/i, 'sRGB'],
  [/^adobe rgb(?: \(1998\)| 1998)$/i, 'Adobe RGB (1998)'],
  [/^(?:display p3|sp3c)$/i, 'Display P3'],
  [/^(?:prophoto rgb|romm rgb)$/i, 'ProPhoto RGB'],
  [/^(?:rec[. ]*2020|bt[. ]*2020)$/i, 'Rec. 2020'],
];

function profileDescription(profile: Buffer) {
  if (profile.length < 132 || profile.toString('ascii', 36, 40) !== 'acsp') return;
  const count = profile.readUInt32BE(128);
  if (count > Math.floor((profile.length - 132) / 12)) return;
  for (let i = 0; i < count; i++) {
    const entry = 132 + i * 12;
    if (profile.toString('ascii', entry, entry + 4) !== 'desc') continue;
    const offset = profile.readUInt32BE(entry + 4), size = profile.readUInt32BE(entry + 8);
    if (size < 12 || offset + size > profile.length) return;
    const tag = profile.subarray(offset, offset + size);
    const type = tag.toString('ascii', 0, 4);
    if (type === 'desc') {
      const length = tag.readUInt32BE(8);
      if (length > 0 && length <= 256 && 12 + length <= size) return tag.toString('ascii', 12, 11 + length);
    }
    if (type === 'mluc' && size >= 28 && tag.readUInt32BE(8) > 0 && tag.readUInt32BE(12) === 12) {
      const length = tag.readUInt32BE(20), start = tag.readUInt32BE(24);
      if (length > 0 && length <= 256 && length % 2 === 0 && start >= 28 && start + length <= size) {
        return Buffer.from(tag.subarray(start, start + length)).swap16().toString('utf16le');
      }
    }
    return;
  }
}

export function colourProfileName(profile: Buffer | undefined) {
  if (!profile?.length) return null;
  const description = profileDescription(profile)?.trim() ?? '';
  // Publish recognised profile names only. Custom descriptions may contain names or device details.
  return descriptions.find(([pattern]) => pattern.test(description))?.[1] ?? 'Embedded ICC profile';
}
