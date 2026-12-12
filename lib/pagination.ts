export const GALLERY_PAGE_SIZE = 24;
export const ADMIN_PHOTO_PAGE_SIZE = 10;
export const ORDER_PAGE_SIZE = 20;
export const MAIL_PAGE_SIZE = 25;
const MAX_PAGE = 10_000;

export function parsePage(value: unknown): number {
  const number = typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : value;
  return typeof number === 'number' && Number.isInteger(number) && number >= 1 && number <= MAX_PAGE ? number : 1;
}
export function pageOf<T>(rows: T[], page: number, size: number) {
  return { items: rows.slice(0, size), page, hasNext: rows.length > size };
}

export function pageCount(count: number, size: number) {
  return Math.min(MAX_PAGE, Math.max(1, Math.ceil(count / size)));
}

export function pageNumbers(page: number, total: number): (number | 'gap')[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

  const nearby = [1];
  for (let number = Math.max(2, page - 1); number <= Math.min(total - 1, page + 1); number++) {
    nearby.push(number);
  }
  nearby.push(total);

  const numbers: (number | 'gap')[] = [1];
  for (let index = 1; index < nearby.length; index++) {
    const number = nearby[index];
    const difference = number - nearby[index - 1];
    if (difference === 2) numbers.push(number - 1);
    if (difference > 2) numbers.push('gap');
    numbers.push(number);
  }
  return numbers;
}
