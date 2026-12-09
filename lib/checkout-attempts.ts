import { isPhotoId } from './catalog-validation';

export type CheckoutAttempts = Record<string, { id: string; createdAt: number }>;
const maxAge = 7 * 24 * 60 * 60 * 1000;
const maxAttempts = 24;
const validSelection = (selection: string) => /^[0-9a-f]{64}$/.test(selection);

export function readCheckoutAttempts(raw: string | null, now: number): CheckoutAttempts {
  try {
    const saved = JSON.parse(raw ?? 'null');
    // Keep attempts written by the previous version so an upgrade can resume them.
    if (typeof saved?.selection === 'string' && validSelection(saved.selection) &&
        typeof saved.id === 'string' && isPhotoId(saved.id)) {
      return { [saved.selection]: { id: saved.id, createdAt: now } };
    }
    const attempts: CheckoutAttempts = {};
    for (const [selection, value] of Object.entries(saved ?? {})) {
      const entry = value as CheckoutAttempts[string] | null;
      if (validSelection(selection) && typeof entry?.id === 'string' && isPhotoId(entry.id) &&
          Number.isFinite(entry.createdAt) && entry.createdAt <= now && entry.createdAt > now - maxAge) {
        attempts[selection] = { id: entry.id, createdAt: entry.createdAt };
      }
    }
    return attempts;
  } catch { return {}; }
}

export function selectCheckoutAttempt(attempts: CheckoutAttempts, selection: string, now: number, newId: () => string, replaceId?: string) {
  const existing = attempts[selection];
  if (existing && existing.id !== replaceId) return { id: existing.id, attempts };
  const id = newId();
  const remaining = Object.entries(attempts).filter(([key]) => key !== selection)
    .sort(([, a], [, b]) => b.createdAt - a.createdAt).slice(0, maxAttempts - 1);
  return { id, attempts: { ...Object.fromEntries(remaining), [selection]: { id, createdAt: now } } };
}
