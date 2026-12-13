import { currentAdmin } from '../../../../lib/admin-access';
import { InputError } from '../../../../lib/catalog-validation';
import { smallForm } from '../../../../lib/http-form';
import { startDirectPhotoUpload } from '../../../../lib/direct-photo-upload';
import { directPhotoUploadsEnabled } from '../../../../lib/object-storage';
import { isShopRuntime, shopHeaders } from '../../../../lib/security';

export async function POST(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!isShopRuntime() || !shopHeaders(request.headers, true) || !directPhotoUploadsEnabled()) {
    return new Response(null, { status: 404, headers });
  }
  const email = await currentAdmin(true);
  if (!email) return Response.json({ message: 'Sign in to administration again.' }, { status: 401, headers });
  try {
    const form = await smallForm(request).catch(() => { throw new InputError('Reload the upload form and try again.'); });
    return Response.json(await startDirectPhotoUpload(email, form), { headers });
  } catch (error) {
    if (error instanceof InputError) return Response.json({ message: error.message }, { status: 400, headers });
    console.error('Could not prepare a private photo upload. Check PostgreSQL and S3 configuration.');
    return Response.json({ message: 'Could not prepare the photo upload. Check the database and private storage settings.' }, { status: 503, headers });
  }
}
