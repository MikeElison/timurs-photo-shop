import Link from 'next/link';
export default function Pagination({ page, hasNext, path, query }: { page: number; hasNext: boolean; path: string; query?: Record<string, string> }) {
  if (page === 1 && !hasNext) return null;
  const href = (number: number) => {
    const params = new URLSearchParams(query);
    if (number > 1) params.set('page', String(number));
    return params.size ? `${path}?${params}` : path;
  };
  return <nav className="pagination" aria-label="Pagination">
    {page > 1 && <Link href={href(page - 1)}>← Previous page</Link>}
    <span aria-current="page">Page {page}</span>
    {hasNext && <Link href={href(page + 1)}>Next page →</Link>}
    {page > 2 && <Link href={href(1)}>First page</Link>}
  </nav>;
}
