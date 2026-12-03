export const GALLERY_PAGE_SIZE = 24;
export const ADMIN_PHOTO_PAGE_SIZE = 10;
export const ORDER_PAGE_SIZE = 20;

export function parsePage(value: unknown): number {
  const number = typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number >= 1 && number <= 10_000 ? number : 1;
}
export function pageOf<T>(rows: T[], page: number, size: number) {
  return { items: rows.slice(0, size), page, hasNext: rows.length > size };
}
