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
