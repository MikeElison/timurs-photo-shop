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
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ page?: string; lead?: string; unpublish?: string }> }) {
  await requireAdmin();
  const staging = isStagingRuntime();
  const params = await searchParams;
  const page = parsePage(params.page);
  let result;
  try { result = await listUploaded(false, page, ADMIN_PHOTO_PAGE_SIZE); }
  catch { return <section className="intro"><h1>Photo database unavailable</h1><p>{staging ? 'Check the staging database connection and migrations.' : <>Run <code>npm run db:start</code> in the project terminal, then reload this page.</>}</p></section>; }
  return <section className="admin">
    <Link href="/">← View gallery</Link>
    <p className="eyebrow">{staging ? 'PRIVATE STAGING' : 'LOCAL DEVELOPMENT ONLY'}</p>
    <h1>Your collection</h1>
    <p>Choose <strong>Use as lead photo</strong> on a published photo to keep it at the top of the storefront.</p>
    <p>Choose <strong>Unpublish photo</strong> to return it to draft. Customers who already bought it can still download it.</p>
    {params.lead === 'set' && <p role="status">Lead photo set.</p>}
    {params.lead === 'cleared' && <p role="status">Lead photo cleared. The gallery will feature the newest published upload.</p>}
    {params.lead === 'unavailable' && <p role="status">That photo is unavailable for this action. Refresh the collection and try again.</p>}
    {params.unpublish === 'done' && <p role="status">Photo unpublished and saved as a draft.</p>}
    {params.unpublish === 'changed' && <p role="status">This photo changed since you opened the page. Review its current status before trying again.</p>}
    <h2>Uploaded photos — page {page}</h2>
    {result.items.length === 0 && <p>{page === 1 ? 'No uploads yet. Your first photo will appear here as a draft.' : 'No uploads on this page. Return to the first page to see your collection.'}</p>}
    {result.items.map(photo => <article className="admin-photo" key={photo.id}>
      <div>
        <h2>{photo.title}</h2>
        <p className="eyebrow">{photo.published ? 'Published' : 'Draft'}{photo.featured && ' · Lead photo'}</p>
        <img src={photo.preview} width={photo.width} height={photo.height} loading="lazy" decoding="async" alt={`Watermarked preview: ${photo.title}`} />
        {photo.published && <>
          <p><Link href={`/photos/${photo.slug}`}>Open photo page →</Link></p>
          <div className="admin-photo-actions">
            <form action="/admin/photos/unpublish" method="post">
              <input type="hidden" name="photoId" value={photo.id} />
              <input type="hidden" name="revision" value={photo.revision} />
              <input type="hidden" name="page" value={page} />
              <button className="primary-button" aria-label={`Unpublish photo ${photo.title}`}>Unpublish photo</button>
            </form>
            <form action="/admin/lead-photo" method="post">
              <input type="hidden" name="photoId" value={photo.id} />
              <input type="hidden" name="choice" value={photo.featured ? 'clear' : 'set'} />
              <input type="hidden" name="page" value={page} />
              <button className="secondary-button">{photo.featured ? 'Clear lead photo' : 'Use as lead photo'}</button>
            </form>
          </div>
        </>}
      </div>
      <PhotoForm photo={photo} />
    </article>)}
    <Pagination page={result.page} hasNext={result.hasNext} path="/admin" />
  </section>;
}
