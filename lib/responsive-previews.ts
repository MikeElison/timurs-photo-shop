export const previewSizes = [480, 960] as const;
export type PreviewSize = (typeof previewSizes)[number];
export type PreviewVariants = Partial<Record<PreviewSize, Buffer>>;
export const previewFilename = (size?: PreviewSize) => size ? 'preview-' + size + '.jpg' : 'preview.jpg';

export function previewWidths(width: number, height: number) {
  const edge = Math.max(width, height);
  return previewSizes.filter(size => size < edge).map(size => ({
    size, width: Math.max(1, Math.round(width * size / edge)),
  })).filter(candidate => candidate.width < width);
}

type Preview = { preview: string; width: number; height: number; responsivePreview?: boolean };
export function previewSrcSet(photo: Preview) {
  if (!photo.responsivePreview) return undefined;
  const sources = previewWidths(photo.width, photo.height);
  if (!sources.length) return undefined;
  return [...sources.map(({ size, width }) => photo.preview + '?size=' + size + ' ' + width + 'w'),
    photo.preview + ' ' + photo.width + 'w'].join(', ');
}
