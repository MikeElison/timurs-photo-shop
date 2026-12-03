import Link from 'next/link';
export default function Pagination({ page, hasNext, path }: { page: number; hasNext: boolean; path: string }) {
  if (page === 1 && !hasNext) return null;
  return <nav className="pagination" aria-label="Pagination">
    {page > 1 && <Link href={page === 2 ? path : `${path}?page=${page - 1}`}>← Previous page</Link>}
    <span aria-current="page">Page {page}</span>
    {hasNext && <Link href={`${path}?page=${page + 1}`}>Next page →</Link>}
    {page > 2 && <Link href={path}>First page</Link>}
  </nav>;
}
