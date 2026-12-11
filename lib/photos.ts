import type { CaptureDetails, OriginalSpec, RawFormat } from './photo-metadata';

export type Currency = 'GBP' | 'EUR' | 'USD';
export type Prices = Record<Currency, { personal: number; commercial: number }>;
export type Photo = {
  slug: string; title: string; collection: string; description: string; preview: string; sample: boolean;
  width: number; height: number; originalDimensions?: { width: number; height: number }; prices: Prices;
  imageDescription?: string; responsivePreview?: boolean;
  originalFormat?: 'jpeg' | 'png' | RawFormat; originalBytes?: number; originalColourProfile?: string;
  captureDetails?: CaptureDetails; hiddenOriginalSpecs?: OriginalSpec[];
};

const decimalSize = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
export function downloadSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${decimalSize.format(bytes / (1024 * 1024))} MiB`;
  if (bytes >= 1024) return `${decimalSize.format(bytes / 1024)} KiB`;
  return `${bytes} bytes`;
}

export function aspectRatio({ width, height }: { width: number; height: number }) {
  let a = width, b = height;
  while (b !== 0) [a, b] = [b, a % b];
  const horizontal = width / a, vertical = height / a;
  if (horizontal <= 32 && vertical <= 32) return `${horizontal}:${vertical}`;
  return width >= height ? `${decimalSize.format(width / height)}:1` : `1:${decimalSize.format(height / width)}`;
}
export const currencies: Currency[] = ['GBP', 'EUR', 'USD'];
export const photos = [
  { slug: 'quiet-tide', title: 'Quiet tide', collection: 'Coast', description: 'An imagined shoreline in soft evening light. A sample illustration standing in for a future photograph.', palette: ['#b8c4c3', '#5c8086', '#ded2bb'] },
  { slug: 'highland-light', title: 'Highland light', collection: 'Landscape', description: 'Layers of imagined hills beneath a pale sky. Sample artwork for exploring the shop layout.', palette: ['#c6c9bd', '#546956', '#879176'] },
  { slug: 'last-light', title: 'Last light', collection: 'Landscape', description: 'Warm light over an imagined open landscape. Sample artwork, not a photograph by Timurs.', palette: ['#d8b899', '#8a6658', '#b68f6a'] },
];
// Explicit sample prices in minor units; these are not exchange-rate conversions.
export const prices: Prices = {
  GBP: { personal: 1500, commercial: 6500 },
  EUR: { personal: 1800, commercial: 7800 },
  USD: { personal: 2000, commercial: 8500 },
};
export function money(amount: number, currency: Currency) {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount / 100);
}
