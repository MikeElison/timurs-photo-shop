import { currencies, type Currency, type Prices } from './photos';
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MIB } from './upload-limits';
export class InputError extends Error {}
// Test-shop floors based on Stripe's same-currency settlement minimums.
export const MIN_SALE_PRICE: Record<Currency, number> = { GBP: 30, EUR: 50, USD: 50 };
const MAX_PRICE = 99999999;
export function isSalePrice(amount: unknown, currency: Currency): amount is number {
  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= MIN_SALE_PRICE[currency] && amount <= MAX_PRICE;
}
export function textField(form: FormData, key: string, max: number) {
  const value = form.get(key);
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new InputError(`${key}: enter 1–${max} characters.`);
  return value.trim();
}
export function parsePrice(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !/^\d{1,6}(\.\d{1,2})?$/.test(value)) throw new InputError('Enter each price as a positive amount with at most two decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (minor < 1 || minor > MAX_PRICE) throw new InputError('Prices must be between 0.01 and 999999.99.');
  return minor;
}
function salePrice(form: FormData, currency: Currency, licence: 'personal' | 'commercial') {
  const label = `${licence === 'personal' ? 'Personal' : 'Commercial'} (${currency})`;
  let amount;
  try { amount = parsePrice(form.get(`${currency}-${licence}`)); }
  catch (error) {
    if (error instanceof InputError) throw new InputError(`${label}: ${error.message}`);
    throw error;
  }
  if (!isSalePrice(amount, currency)) throw new InputError(`${label}: enter at least ${(MIN_SALE_PRICE[currency] / 100).toFixed(2)} ${currency}.`);
  return amount;
}
export function photoFields(form: FormData) {
  const prices = {} as Prices;
  for (const currency of currencies) prices[currency] = { personal: salePrice(form, currency, 'personal'), commercial: salePrice(form, currency, 'commercial') };
  const description = form.get('imageDescription');
  const imageDescription = typeof description === 'string' ? description.trim() : '';
  if (imageDescription.length > 300) throw new InputError('Image description: enter up to 300 characters.');
  return { imageDescription: imageDescription || null, title: textField(form, 'title', 120), collection: textField(form, 'collection', 80), description: textField(form, 'description', 2000), prices };
}
export const isPhotoId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);

export function parsePhotoRevision(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const revision = Number(value);
  return revision <= 2147483647 ? revision : undefined;
}

export function uploadFile(value: FormDataEntryValue | null): File {
  if (!(value instanceof File) || value.size === 0 || value.size > MAX_UPLOAD_BYTES) {
    throw new InputError(`Choose a JPEG or PNG up to ${MAX_UPLOAD_MIB} MiB.`);
  }
  return value;
}
