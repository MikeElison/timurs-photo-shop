import { parseQuote, type FxQuote } from './pricing';

export async function fetchExchangeQuote(now = new Date(), request = fetch) {
  // The provider's "latest" feed can be dated tomorrow around a day boundary.
  // Request today's UTC date explicitly, while retaining strict validation of
  // the returned date. The dated URL also keeps cached responses day-specific.
  const url = new URL('https://api.frankfurter.dev/v2/rates');
  url.searchParams.set('base', 'GBP');
  url.searchParams.set('quotes', 'EUR,USD');
  url.searchParams.set('date', now.toISOString().slice(0, 10));
  // Only currency codes and the date leave the server, never photo data/prices.
  // A successful HTTP response can still contain unusable data. Bypass the
  // cache on one retry, keeping both attempts within the five-second budget.
  async function lookup(firstFailure?: string): Promise<FxQuote> {
    const retry = firstFailure !== undefined;
    const signal = AbortSignal.timeout(retry ? 2000 : 3000);
    let reason = 'network';
    let retryable = true;
    try {
      const response = await request(url.toString(), retry
        ? { cache: 'no-store', signal }
        : { next: { revalidate: 3600 }, signal });
      if (!response.ok) {
        reason = `HTTP ${response.status}`;
        retryable = response.status === 408 || response.status >= 500;
        throw new Error('Exchange-rate service unavailable.');
      }
      reason = 'unreadable response';
      const rows = await response.json();
      reason = 'invalid rates or dates';
      return parseQuote(rows, now);
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) reason = 'timeout';
      if (!retry && retryable) return lookup(reason);
      // Log only fixed categories and status codes. Never log response bodies or request data.
      console.warn('Exchange-rate lookup failed.', { first: firstFailure ?? reason, retry: retry ? reason : 'skipped' });
      throw error;
    }
  }
  return lookup();
}
