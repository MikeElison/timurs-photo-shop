'use client';
import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { uploadPhoto, updatePhoto } from '../app/admin/actions';
import { prices, type Photo } from '../lib/photos';
import PriceEditor from './PriceEditor';
import { MAX_UPLOAD_BYTES } from '../lib/upload-limits';
type EditablePhoto = Photo & { id: string; published: boolean; revision: number };
const oversizedImage = 'Choose an image up to 20 MiB.';
export default function PhotoForm({ photo }: { photo?: EditablePhoto }) {
  const [state, action, pending] = useActionState(photo ? updatePhoto : uploadPhoto, { message: '' });
  const formRef = useRef<HTMLFormElement>(null);
  const [uploadVersion, setUploadVersion] = useState(0);
  const [ratesLoading, setRatesLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  // Each editor keeps the revision it opened until its own save succeeds.
  const [openedRevision, setOpenedRevision] = useState(photo?.revision);
  useEffect(() => {
    if (state.revision !== undefined) setOpenedRevision(state.revision);
  }, [state.revision]);
  useEffect(() => { if (state.ok && !photo) { formRef.current?.reset(); setUploadVersion(version => version + 1); } }, [state, photo]);
  const prefix = photo?.id ?? 'new';
  const [visibility, setVisibility] = useState(photo?.published ? 'published' : 'draft');
  return <form method="post" ref={formRef} className="photo-form" aria-label={photo ? `Edit ${photo.title}` : 'Add a photo'} onSubmit={event => {
    event.preventDefault();
    if (ratesLoading || pending || state.conflict) return;
    const data = new FormData(event.currentTarget);
    const file = data.get('photo');
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      setFileError(oversizedImage);
      return;
    }
    // React's automatic action-form reset can restore a stale visibility selection.
    // Dispatch explicitly so edits stay visible; only a successful new upload resets.
    startTransition(() => action(data));
  }}>
    <fieldset disabled={pending}>
      <legend>{photo ? 'Edit photo and prices' : 'Add a photo'}</legend>
      {photo ? <>
        <input type="hidden" name="id" value={photo.id}/>
        <input type="hidden" name="revision" value={state.revision ?? openedRevision}/>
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
    <PriceEditor key={uploadVersion} prefix={prefix} initialPrices={photo?.prices ?? prices} onBusyChange={setRatesLoading}/>
      {photo && <label>Visibility<select name="status" value={visibility} onChange={event => setVisibility(event.target.value)}><option value="draft">Draft — hidden from gallery</option><option value="published">Published — preview visible in gallery</option></select></label>}
      <button className="primary-button" type="submit" disabled={pending || ratesLoading || !!fileError || state.conflict}>{pending ? 'Saving…' : photo ? 'Save changes' : 'Upload and save draft'}</button>
    </fieldset>
    <p role="status" className={state.ok ? 'success' : 'form-error'}>{state.message}</p>
    {state.conflict && <button type="button" className="text-button" onClick={() => window.location.reload()}>Reload collection</button>}
  </form>;
}
