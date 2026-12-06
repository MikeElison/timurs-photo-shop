import Link from 'next/link';
import { requireLocalAdmin } from '../../../../lib/admin-access';
import PhotoForm from '../../../../components/PhotoForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Add a new photo | Timurs Photography' };
export default async function NewPhotoPage() {
  await requireLocalAdmin();
  return <section className="admin"><h1>Add a new photo</h1><p>New photos are saved as drafts. Review them in Your collection before publishing.</p><PhotoForm/><p><Link href="/admin">Return to Your collection</Link></p></section>;
}
