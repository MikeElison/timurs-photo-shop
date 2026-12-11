export const buyerLabels = {
  first_guest: 'New guest',
  returning_guest: 'Returning guest',
  first_registered: 'New registered buyer',
  returning_registered: 'Returning registered buyer',
} as const;

export type BuyerLabel = keyof typeof buyerLabels;

export function buyerLabelFilter(value: unknown): BuyerLabel | undefined {
  return typeof value === 'string' && Object.hasOwn(buyerLabels, value) ? value as BuyerLabel : undefined;
}
