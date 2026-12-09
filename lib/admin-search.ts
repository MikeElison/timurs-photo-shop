export function adminSearch(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 254) : '';
}

export function collectionFilters(q: unknown, visibility: unknown, sort: unknown, direction: unknown): Record<string, string> {
  const query = adminSearch(q).slice(0, 120);
  return {
    ...(query ? { q: query } : {}),
    ...(visibility === 'draft' || visibility === 'published' ? { visibility } : {}),
    ...(sort === 'published' || sort === 'edited' ? { sort } : {}),
    ...(direction === 'oldest' ? { direction } : {}),
  };
}
import { parsePage } from './pagination';


export type CollectionViewParams = { q?: unknown; visibility?: unknown; sort?: unknown; direction?: unknown; page?: unknown };

export function collectionView({ q, visibility, sort, direction, page: requestedPage }: CollectionViewParams) {
  const page = parsePage(requestedPage);
  return { ...collectionFilters(q, visibility, sort, direction), ...(page > 1 ? { page: String(page) } : {}) };
}

export function collectionHref(path: string, query: Record<string, string>) {
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
}
