export type ByteRange = { start: number; end: number };
export type OriginalRange = ByteRange & { total: number; etag?: string };

export function parseByteRange(header: string | null) {
  // Download managers request a single range. Ignore unsupported units and multipart ranges.
  const match = header?.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (!match[1] && !match[2])) return undefined;
  return { first: match[1] ? Number(match[1]) : undefined, last: match[2] ? Number(match[2]) : undefined };
}

export function resolveByteRange({ first, last }: NonNullable<ReturnType<typeof parseByteRange>>, size: number): ByteRange | null {
  const start = first ?? Math.max(0, size - (last ?? 0));
  const end = first === undefined ? size - 1 : Math.min(last ?? size - 1, size - 1);
  return start <= end ? { start, end } : null;
}

export const contentRange = ({ start, end, total }: OriginalRange) => `bytes ${start}-${end}/${total}`;
