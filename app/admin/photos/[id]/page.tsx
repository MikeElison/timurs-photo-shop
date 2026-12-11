import Link from 'next/link';
import { notFound } from 'next/navigation';
import PhotoForm from '../../../../components/PhotoForm';
import { requireAdmin } from '../../../../lib/admin-access';
import { findUploaded } from '../../../../lib/catalog';
import { previewSrcSet } from '../../../../lib/responsive-previews';
import { collectionHref, collectionView, type CollectionViewParams } from '../../../../lib/admin-search';
import { deletionPhoto } from '../../../../lib/photo-deletion';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit photo | Timurs Photography' };
export default async function EditPhoto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<CollectionViewParams> }) {
  await requireAdmin();
  const photo = await findUploaded((await params).id, false);
  if (!photo) notFound();
  const view = collectionView(await searchParams);
  const deletion = photo.published ? undefined : await deletionPhoto(photo.id);
  return <section className="admin">
    <Link href={collectionHref('/admin', view)}>← Your collection</Link>
    <h1>Edit {photo.title}</h1>
    <div className="admin-photo-editor">
      <img src={photo.preview} srcSet={previewSrcSet(photo)} sizes="(max-width: 760px) 88vw, 28vw"
        width={photo.width} height={photo.height} alt={photo.imageDescription ?? photo.description} />
      <PhotoForm photo={photo} view={view} />
    </div>
    {deletion?.sold ? <p>This photo has sold. Keep it as a draft to preserve buyers’ downloads.</p>
      : deletion?.unresolved ? <p>Resolve this photo’s checkout in Orders before deleting it.</p>
      : deletion && <p><Link href={collectionHref(`/admin/photos/${photo.id}/delete`, view)}>Delete this draft</Link></p>}
  </section>;
}
