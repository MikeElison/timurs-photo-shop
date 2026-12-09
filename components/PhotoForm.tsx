'use client';
import { startTransition, useActionState, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { uploadPhoto, updatePhoto, type ActionState } from '../app/admin/actions';
import { prices, type Photo } from '../lib/photos';
import PriceEditor from './PriceEditor';
import { MAX_UPLOAD_BYTES } from '../lib/upload-limits';
import { isPhotoId } from '../lib/catalog-validation';
import { collectionHref } from '../lib/admin-search';
type EditablePhoto = Photo & { id: string; published: boolean; revision: number };
const oversizedImage = 'Choose an image up to 20 MiB.';

function uploadAttemptId() {
  const url = new URL(window.location.href);
  const marker = '#upload=';
  const attempt = url.hash.startsWith(marker) ? url.hash.slice(marker.length) : '';
  if (isPhotoId(attempt)) return attempt;
  const id = crypto.randomUUID();
  // Keep the attempt through a reload. Starting a new upload navigation clears the fragment.
  url.hash = marker + id;
  window.history.replaceState(null, '', url);
  return id;
}

export default function PhotoForm({ photo, view = {} }: { photo?: EditablePhoto; view?: Record<string, string> }) {
  const savePhoto = photo ? updatePhoto : uploadPhoto;
  const [state, action, pending] = useActionState(async (previous: ActionState, data: FormData) => {
    try {
      return await savePhoto(previous, data);
    } catch (error) {
      unstable_rethrow(error);
      // An interrupted response can happen before or after the database save.
      return { message: 'Could not confirm the photo was saved.', unconfirmed: true };
    }
  }, { message: '' });
  const [ratesLoading, setRatesLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  const editConflict = !!photo && !!state.conflict;
  // Each editor keeps the revision it opened until its own save succeeds.
  const [openedRevision] = useState(photo?.revision);
  const prefix = photo?.id ?? 'new';
  const [visibility, setVisibility] = useState(photo?.published ? 'published' : 'draft');
  return <form method="post" className="photo-form" aria-label={photo ? `Edit ${photo.title}` : 'Add a photo'} onSubmit={event => {
    event.preventDefault();
    if (ratesLoading || pending || editConflict) return;
    const data = new FormData(event.currentTarget);
    const file = data.get('photo');
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      setFileError(oversizedImage);
      return;
    }
    if (!photo) data.set('attemptId', uploadAttemptId());
    // Preserve the fields on validation errors. A successful action navigates away.
    startTransition(() => action(data));
  }}>
    <fieldset disabled={pending}>
      <legend>{photo ? 'Edit photo and prices' : 'Add a photo'}</legend>
      {photo ? <>
        <input type="hidden" name="id" value={photo.id}/>
        <input type="hidden" name="revision" value={openedRevision}/>
        {Object.entries(view).map(([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
      </> : <label>Original image
        <input name="photo" type="file" accept="image/jpeg,image/png" required
          aria-invalid={!!fileError} aria-describedby="new-photo-limit new-photo-error"
          onChange={event => setFileError((event.currentTarget.files?.[0]?.size ?? 0) > MAX_UPLOAD_BYTES ? oversizedImage : '')}/>
        <small id="new-photo-limit">JPEG or PNG · up to 20 MiB and 50 megapixels. Images too small or narrow to watermark are rejected. The original stays private.</small>
        <span id="new-photo-error" className="form-error" role="status">{fileError}</span>
      </label>}
      <label>Title<input name="title" maxLength={120} defaultValue={photo?.title} required/></label>
      <label>Collection<input name="collection" maxLength={80} defaultValue={photo?.collection} required/></label>
      <label>Description<textarea name="description" maxLength={2000} defaultValue={photo?.description} required rows={3}/></label>
      <label>Image description for accessibility
      <textarea name="imageDescription" maxLength={300} defaultValue={photo?.imageDescription} rows={2} aria-describedby={'image-description-help-' + prefix}/>
      <small id={'image-description-help-' + prefix}>Describe what the photograph shows in a sentence, for people who can’t see the image.</small>
    </label>
    <PriceEditor prefix={prefix} initialPrices={photo?.prices ?? prices} onBusyChange={setRatesLoading}/>
      {photo && <label>Visibility<select name="status" value={visibility} onChange={event => setVisibility(event.target.value)}><option value="draft">Draft — hidden from gallery</option><option value="published">Published — preview visible in gallery</option></select></label>}
      <button className="primary-button" type="submit" disabled={pending || ratesLoading || !!fileError || editConflict}>{pending ? 'Saving…' : photo ? 'Save changes' : 'Upload and save draft'}</button>
    </fieldset>
    <p role="status" className="form-error">
      {state.message}
      {state.unconfirmed && <>
        {' '}{photo ? 'Check the current photo before retrying.' : 'Retry with the same photo and details to recover this upload.'}{' '}
        <a href={collectionHref('/admin', view)} target="_blank" rel="noopener">Open Your collection (opens in a new tab)</a>.
      </>}
    </p>
    {state.conflict && (photo
      ? <button type="button" className="text-button" onClick={() => window.location.reload()}>Reload photo editor</button>
      : <a href="/admin">Return to Your collection</a>)}
  </form>;
}
