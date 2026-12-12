import Link from 'next/link';
import { pageNumbers } from '../lib/pagination';

type Props = { page: number; path: string; query?: Record<string, string> } &
  ({ hasNext: boolean; totalPages?: never } | { totalPages: number; hasNext?: never });

export default function Pagination({ page, hasNext, totalPages, path, query }: Props) {
  const nextPage = totalPages === undefined ? hasNext : page < totalPages;
  if (page === 1 && !nextPage) return null;
  const href = (number: number) => {
    const params = new URLSearchParams(query);
    if (number > 1) params.set('page', String(number));
    else params.delete('page');
    return params.size ? `${path}?${params}` : path;
  };
  if (totalPages !== undefined) return <nav className="pagination numbered-pagination" aria-label="Pagination">
    <span className="pagination-summary">{`Page ${page} of ${totalPages}`}</span>
    {page > 1 && <Link href={href(page - 1)} prefetch={false} rel="prev">← Previous page</Link>}
    <ul className="pagination-numbers" role="list">
      {pageNumbers(page, totalPages).map((number, index) => number === 'gap'
        ? <li key={`gap-${index}`} aria-hidden="true">…</li>
        : <li key={number}><Link href={href(number)} prefetch={false} aria-label={`Page ${number}`}
          aria-current={number === page ? 'page' : undefined}>{number}</Link></li>)}
    </ul>
    {nextPage && <Link href={href(page + 1)} prefetch={false} rel="next">Next page →</Link>}
  </nav>;
  return <nav className="pagination" aria-label="Pagination">
    {page > 1 && <Link href={href(page - 1)}>← Previous page</Link>}
    <span aria-current="page">Page {page}</span>
    {nextPage && <Link href={href(page + 1)}>Next page →</Link>}
    {page > 2 && <Link href={href(1)}>First page</Link>}
  </nav>;
}
