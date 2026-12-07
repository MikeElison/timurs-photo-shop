import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../lib/admin-access';
import { listUploaded } from '../../lib/catalog';
import PhotoForm from '../../components/PhotoForm';
import Pagination from '../../components/Pagination';
import { ADMIN_PHOTO_PAGE_SIZE, parsePage } from '../../lib/pagination';
import { isStagingRuntime } from '../../lib/security';
export const metadata: Metadata = { title: 'Photo administration | Timurs' };
export const dynamic = 'force-dynamic';
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireAdmin();
  const staging = isStagingRuntime();
  const page = parsePage((await searchParams).page);
  let result;
  try { result = await listUploaded(false, page, ADMIN_PHOTO_PAGE_SIZE); }
  catch { return <section className="intro"><h1>Photo database unavailable</h1><p>{staging ? 'Check the staging database connection and migrations.' : <>Run <code>npm run db:start</code> in the project terminal, then reload this page.</>}</p></section>; }
  return <section className="admin"><Link href="/">← View gallery</Link><p className="eyebrow">{staging ? "PRIVATE STAGING" : "LOCAL DEVELOPMENT ONLY"}</p><h1>Your collection</h1><p>Draft and published photos appear here. Choose Add a new photo in the menu to upload. Purchases use Stripe test mode only.</p><h2>Uploaded photos — page {page}</h2>{result.items.length === 0 && <p>{page === 1 ? 'No uploads yet. Your first photo will appear here as a draft.' : 'No uploads on this page. Return to the first page to see your collection.'}</p>}{result.items.map(photo => <article className="admin-photo" key={photo.id}><div><h2>{photo.title}</h2><p className="eyebrow">{photo.published ? 'Published' : 'Draft'}</p><img src={photo.preview} width={photo.width} height={photo.height} loading="lazy" decoding="async" alt={`Watermarked preview: ${photo.title}`}/>{photo.published && <p><Link href={`/photos/${photo.slug}`}>Open photo page →</Link></p>}</div><PhotoForm photo={photo}/></article>)}<Pagination page={result.page} hasNext={result.hasNext} path="/admin"/></section>;
}
