export function adminSearch(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 254) : '';
}

export function collectionFilters(q: unknown, visibility: unknown): Record<string, string> {
  const query = adminSearch(q).slice(0, 120);
  return {
    ...(query ? { q: query } : {}),
    ...(visibility === 'draft' || visibility === 'published' ? { visibility } : {}),
  };
}
