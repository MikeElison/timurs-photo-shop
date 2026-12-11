import Link from 'next/link';
import { requireAdmin } from '../../../../lib/admin-access';
import PhotoForm from '../../../../components/PhotoForm';
import { directPhotoUploadsEnabled } from '../../../../lib/object-storage';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Add a new photo | Timurs Photography' };
export default async function NewPhotoPage() {
  await requireAdmin();
  return <section className="admin"><h1>Add a new photo</h1><p>New photos are saved as drafts. Review them in Your collection before publishing.</p><PhotoForm directUploadEnabled={directPhotoUploadsEnabled()}/><p><Link href="/admin">Return to Your collection</Link></p></section>;
}
