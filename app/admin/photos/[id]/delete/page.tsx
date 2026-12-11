import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '../../../../../lib/admin-access';
import { collectionHref, collectionView, type CollectionViewParams } from '../../../../../lib/admin-search';
import { isPhotoId } from '../../../../../lib/catalog-validation';
import { deletionPhoto } from '../../../../../lib/photo-deletion';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Delete photo | Timurs' };

export default async function DeletePhotoPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<CollectionViewParams & { deletion?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  if (!isPhotoId(id)) notFound();
  const photo = await deletionPhoto(id);
  if (!photo) notFound();
  const search = await searchParams;
  const view = collectionView(search);
  const pending = Boolean(photo.deletion_requested_at);
  const problem = photo.sold ? 'This photo has been purchased. Keep it as a draft to preserve buyers’ downloads.'
    : photo.published ? 'Unpublish the photo before deleting it.'
    : photo.unresolved ? 'This photo has a checkout that needs to be resolved. Check its payment in Orders before deleting it.'
    : undefined;

  return <section className="admin">
    <Link href={collectionHref('/admin', view)}>← Your collection</Link>
    <h1>{pending ? 'Finish deleting' : 'Delete'} {photo.title}</h1>
    {search.deletion === 'storage' && <p role="alert">Storage could not be checked. Check the bucket permissions and try again.</p>}
    {search.deletion === 'retry' && <p role="alert">Deletion started, but the shop could not finish removing this photo. Check storage and retry below.</p>}
    {search.deletion === 'blocked' && <p role="status">The photo or its orders changed. Review the current details below.</p>}
    {problem ? <p>{problem}</p> : <form className="photo-deletion" action="/admin/photos/delete" method="post">
      <p>{pending ? 'This photo is hidden while deletion is pending.'
        : 'This permanently removes the photo, its original file and all watermarked previews.'}</p>
      <input type="hidden" name="photoId" value={photo.id}/>
      <input type="hidden" name="revision" value={photo.revision}/>
      {Object.entries(view).map(([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
      <label><input type="checkbox" name="confirmed" value="yes" required/> I want to permanently delete this photo and its files.</label>
      <div className="photo-deletion-actions">
        <button className="primary-button delete-photo-button" type="submit">{pending ? 'Retry permanent deletion' : 'Delete photo permanently'}</button>
        <Link href={collectionHref(pending ? '/admin' : '/admin/photos/' + photo.id, view)}>Cancel</Link>
      </div>
    </form>}
  </section>;
}
