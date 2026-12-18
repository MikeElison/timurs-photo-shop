import type { Metadata } from 'next';
import Form from 'next/form';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireAdmin } from '../../lib/admin-access';
import { listAdminPhotos, listUploaded } from '../../lib/catalog';
import { collectionFilters, collectionHref, collectionView } from '../../lib/admin-search';
import { previewSrcSet } from '../../lib/responsive-previews';
import CollectionSelect from '../../components/CollectionSelect';
import Pagination from '../../components/Pagination';
import { ADMIN_PHOTO_PAGE_SIZE, pageCount, parsePage } from '../../lib/pagination';
import { isStagingRuntime } from '../../lib/security';
import { pendingPhotoDeletions } from '../../lib/photo-deletion';
import { fileFormatLabel, rawFormats } from '../../lib/photo-metadata';
export const metadata: Metadata = { title: 'Photo administration | Timurs' };
export const dynamic = 'force-dynamic';
const ukTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });

function PhotoTime({ date }: { date: Date | null }) {
  return date ? <time dateTime={date.toISOString()}>{ukTime.format(date)}</time> : 'Not recorded';
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<{
  page?: string; lead?: string; unpublish?: string; saved?: string; raw?: string; deletion?: string; q?: string; visibility?: string; sort?: string; direction?: string;
}> }) {
  await requireAdmin();
  const staging = isStagingRuntime();
  const params = await searchParams;
  const recognised = rawFormats.find(format => format === params.raw);
  const page = parsePage(params.page);
  const filters = collectionFilters(params.q, params.visibility, params.sort, params.direction);
  const view = collectionView(params);
  const hasFilters = Object.keys(filters).length > 0;
  const matchingPhotos = Boolean(filters.q || filters.visibility);
  let result, leadPhoto, pendingDeletions, totalPhotos;
  try {
    const [listing, published, pending] = await Promise.all([
      listAdminPhotos(page, ADMIN_PHOTO_PAGE_SIZE, filters),
      listUploaded(true, 1, 1),
      pendingPhotoDeletions(),
    ]);
    result = listing;
    leadPhoto = published.items[0];
    pendingDeletions = pending;
    totalPhotos = listing.total;
  }
  catch { return <section className="intro"><h1>Photo database unavailable</h1><p>{staging ? 'Check the staging database connection and migrations.' : <>Run <code>npm run db:start</code> in the project terminal, then reload this page.</>}</p></section>; }
  const totalPages = pageCount(totalPhotos, ADMIN_PHOTO_PAGE_SIZE);
  if (page > totalPages) {
    const { saved, lead, unpublish, deletion } = params;
    redirect(collectionHref('/admin', {
      ...filters, ...(totalPages > 1 && { page: String(totalPages) }),
      ...(saved && { saved }), ...(lead && { lead }), ...(unpublish && { unpublish }), ...(deletion && { deletion }),
    }));
  }
  const photoCount = `${totalPhotos.toLocaleString('en-GB')}${matchingPhotos ? ' matching' : ''} ${totalPhotos === 1 ? 'photo' : 'photos'}`;
  return <section className="admin">
    <Link href="/">← View gallery</Link>
    <p className="eyebrow">{staging ? 'PRIVATE STAGING' : 'LOCAL DEVELOPMENT ONLY'}</p>
    <h1>Your collection</h1>
    {params.saved === 'upload' && <p className="success" role="status">Photo uploaded and saved as a draft.
      {recognised && ` The shop recognised a RAW original. Buyers will receive ${fileFormatLabel(recognised)}.`}</p>}
    {params.saved === 'published' && <p className="success" role="status">Saved and published to the gallery.</p>}
    {params.saved === 'draft' && <p className="success" role="status">Changes saved. The photo is a draft.</p>}
    {params.deletion === 'done' && <p className="success" role="status">Photo and its files permanently deleted.</p>}
    {pendingDeletions.length > 0 && <section className="mail-attention" aria-label="Incomplete photo deletions">
      <h2>Incomplete photo deletions</h2>
      <ul>{pendingDeletions.map(photo => <li key={photo.id}>
        <Link href={collectionHref(`/admin/photos/${photo.id}/delete`, view)}>Finish deleting {photo.title}</Link>
      </li>)}</ul>
    </section>}
    <p>Choose <strong>Use as lead photo</strong> on a published photo to keep it at the top of the storefront.</p>
    <p>Choose <strong>Unpublish photo</strong> to return it to draft. Customers who already bought it can still download it.</p>
    {params.lead === 'set' && <p role="status">Lead photo set.</p>}
    {params.lead === 'cleared' && <p role="status">Lead photo cleared. The gallery will feature the newest published upload.</p>}
    {params.lead === 'unavailable' && <p role="status">That photo is unavailable for this action. Refresh the collection and try again.</p>}
    {params.unpublish === 'done' && <p role="status">Photo unpublished and saved as a draft.</p>}
    {params.unpublish === 'changed' && <p role="status">This photo changed since you opened the page. Review its current status before trying again.</p>}
    <Form className="admin-search admin-filters" action="/admin" scroll={false} role="search" aria-label="Find photographs">
      <div className="admin-search-fields">
        <label>Title or collection<input key={filters.q ?? ''} type="search" name="q" maxLength={120} defaultValue={filters.q} /></label>
        <button type="submit" className="primary-button">Find photos</button>
      </div>
      <CollectionSelect name="visibility" label="Status" value={filters.visibility}>
        <option value="">All photos</option>
        <option value="draft">Draft</option>
        <option value="published">Published</option>
      </CollectionSelect>
      <CollectionSelect name="sort" label="Sort by" value={filters.sort}>
        <option value="">Upload date</option>
        <option value="published">Publication date</option>
        <option value="edited">Last edited</option>
      </CollectionSelect>
      <CollectionSelect name="direction" label="Order" value={filters.direction}>
        <option value="">Newest first</option>
        <option value="oldest">Oldest first</option>
      </CollectionSelect>
      {hasFilters && <Link href="/admin">Clear filters</Link>}
    </Form>
    <h2>Uploaded photos</h2>
    <p role="status" aria-atomic="true">{photoCount}</p>
    {!totalPhotos && !matchingPhotos && <p>Your first upload will appear here as a draft.</p>}
    {result.items.length > 0 && <p>Dates and times are shown in UK time.</p>}
    {leadPhoto && !result.items.some(photo => photo.id === leadPhoto.id) && <p>
      <strong>{leadPhoto.featured ? 'Lead photo' : 'Automatic lead photo'}</strong>{' '}
      <Link href={collectionHref('/admin/photos/' + leadPhoto.id, view)}>{leadPhoto.title}</Link>
    </p>}
    {result.items.map(photo => <article className="admin-photo" key={photo.id}>
      <img src={photo.preview} srcSet={previewSrcSet(photo)} sizes="136px" width={photo.width} height={photo.height}
        loading="lazy" decoding="async" alt="" />
      <div className="admin-photo-details">
        <h3>{photo.title}</h3>
        <p>{photo.collection}</p>
        {photo.originalFormat && <p>Original file · {fileFormatLabel(photo.originalFormat)}</p>}
        <p className="admin-photo-status">
          <span className="eyebrow">{photo.published ? 'Published' : 'Draft'}</span>
          {leadPhoto?.id === photo.id && <strong className="admin-photo-lead">
            {leadPhoto.featured ? 'Lead photo' : 'Automatic lead photo'}
          </strong>}
        </p>
        <dl className="admin-photo-dates">
          <div><dt>{photo.published ? 'Published' : 'Last published'}</dt><dd><PhotoTime date={photo.publishedAt} /></dd></div>
          <div><dt>Last edited</dt><dd><PhotoTime date={photo.lastEditedAt} /></dd></div>
        </dl>
        <Link className="admin-edit-link" href={collectionHref('/admin/photos/' + photo.id, view)} aria-label={'Edit ' + photo.title}>Edit</Link>
        {photo.published && <>
          <p><Link href={`/photos/${photo.slug}`}>Open photo page →</Link></p>
          <div className="admin-photo-actions">
            <form action="/admin/photos/unpublish" method="post">
              <input type="hidden" name="photoId" value={photo.id} />
              <input type="hidden" name="revision" value={photo.revision} />
              <input type="hidden" name="page" value={page} />
              {Object.entries(filters).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
              <button className="primary-button" aria-label={`Unpublish photo ${photo.title}`}>Unpublish photo</button>
            </form>
            <form action="/admin/lead-photo" method="post">
              <input type="hidden" name="photoId" value={photo.id} />
              <input type="hidden" name="choice" value={photo.featured ? 'clear' : 'set'} />
              <input type="hidden" name="page" value={page} />
              {Object.entries(filters).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
              <button className="secondary-button">{photo.featured ? 'Clear lead photo' : 'Use as lead photo'}</button>
            </form>
          </div>
        </>}
      </div>
    </article>)}
    <Pagination page={page} totalPages={totalPages} path="/admin" query={filters} />
  </section>;
}
