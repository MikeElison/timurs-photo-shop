import Link from 'next/link';
import { notFound } from 'next/navigation';
import PhotoForm from '../../../../components/PhotoForm';
import { requireAdmin } from '../../../../lib/admin-access';
import { findUploaded } from '../../../../lib/catalog';
import { previewSrcSet } from '../../../../lib/responsive-previews';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit photo | Timurs Photography' };
export default async function EditPhoto({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const photo = await findUploaded((await params).id, false);
  if (!photo) notFound();
  return <section className="admin">
    <Link href="/admin">← Your collection</Link>
    <h1>Edit {photo.title}</h1>
    <div className="admin-photo-editor">
      <img src={photo.preview} srcSet={previewSrcSet(photo)} sizes="(max-width: 760px) 88vw, 28vw"
        width={photo.width} height={photo.height} alt={photo.imageDescription ?? photo.description} />
      <PhotoForm photo={photo} />
    </div>
  </section>;
}
