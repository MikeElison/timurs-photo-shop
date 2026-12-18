'use client';
import { startTransition, useActionState, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';
import { uploadPhoto, updatePhoto, type ActionState } from '../app/admin/actions';
import { prices, type Photo } from '../lib/photos';
import PriceEditor from './PriceEditor';
import { MAX_RAW_UPLOAD_BYTES, MAX_UPLOAD_BYTES, MAX_UPLOAD_MIB } from '../lib/upload-limits';
import { isPhotoId } from '../lib/catalog-validation';
import { collectionHref } from '../lib/admin-search';
import { hasRawHeader, rawFormat, rawFormats, rawHeaderLength, uploadFormat } from '../lib/photo-metadata';
import OriginalPhotoDetails from './OriginalPhotoDetails';
type EditablePhoto = Photo & { id: string; published: boolean; revision: number };

async function fileProblem(file: File | undefined, directUploadEnabled: boolean) {
  if (!file) return '';
  if (rawFormat(file.name)) {
    if (!directUploadEnabled) return 'RAW uploads require private Amazon S3 storage.';
    return file.size > MAX_RAW_UPLOAD_BYTES ? 'Choose a RAW file up to 250 MiB.' : '';
  }
  if (file.size <= MAX_UPLOAD_BYTES) return '';
  if (directUploadEnabled && uploadFormat(file.name) === 'jpeg') {
    try {
      if (hasRawHeader(new Uint8Array(await file.slice(0, rawHeaderLength).arrayBuffer()))) {
        return file.size > MAX_RAW_UPLOAD_BYTES ? 'Choose a RAW file up to 250 MiB.' : '';
      }
    } catch { return 'Could not read this file. Select it again.'; }
  }
  return `Choose a JPEG or PNG up to ${MAX_UPLOAD_MIB} MiB.`;
}

async function uploadDirectly(file: File, attemptId: string) {
  const request = new URLSearchParams({ name: file.name, size: String(file.size), attemptId });
  if (file.size > MAX_UPLOAD_BYTES && uploadFormat(file.name) === 'jpeg') request.set('rawCandidate', '1');
  const signed = await fetch('/admin/photos/direct-upload', { method: 'POST', body: request });
  const data = await signed.json().catch(() => null);
  if (!signed.ok || !data?.url || !isPhotoId(data.id)) {
    throw new Error(data?.message ?? 'Could not prepare the photo upload. Sign in to administration and try again.');
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(data.fields)) form.append(key, String(value));
  form.append('file', file);
  const uploaded = await fetch(data.url, { method: 'POST', body: form, credentials: 'omit' }).catch(() => undefined);
  if (!uploaded?.ok) throw new Error('Could not send the photo to private storage. Try again. If it persists, check the S3 upload permissions and CORS settings.');
  return data.id as string;
}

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

export default function PhotoForm({ photo, view = {}, directUploadEnabled = false }: { photo?: EditablePhoto; view?: Record<string, string>; directUploadEnabled?: boolean }) {
  const savePhoto = photo ? updatePhoto : uploadPhoto;
  const [uploadPhase, setUploadPhase] = useState('');
  const [state, action, pending] = useActionState(async (previous: ActionState, data: FormData) => {
    const file = data.get('photo');
    if (!photo && directUploadEnabled && file instanceof File && uploadFormat(file.name)) {
      setUploadPhase('Uploading the original…');
      try {
        data.set('directUploadId', await uploadDirectly(file, String(data.get('attemptId'))));
        data.delete('photo');
        setUploadPhase('Creating the watermarked preview…');
      } catch (error) {
        setUploadPhase('');
        return { message: error instanceof Error ? error.message : 'Could not upload the photo.' };
      }
    }
    try {
      return await savePhoto(previous, data);
    } catch (error) {
      unstable_rethrow(error);
      // An interrupted response can happen before or after the database save.
      return { message: 'Could not confirm the photo was saved.', unconfirmed: true };
    } finally { setUploadPhase(''); }
  }, { message: '' });
  const [ratesLoading, setRatesLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>('');
  async function checkFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    // Pause submission while reading the header. A newer selection takes precedence.
    setFileError(null);
    const problem = await fileProblem(file, directUploadEnabled);
    if (input.files?.[0] === file) setFileError(problem);
  }
  const editConflict = !!photo && !!state.conflict;
  const saveDisabled = ratesLoading || pending || editConflict || fileError !== '';
  // Each editor keeps the revision it opened until its own save succeeds.
  const [openedRevision] = useState(photo?.revision);
  const prefix = photo?.id ?? 'new';
  const [visibility, setVisibility] = useState(photo?.published ? 'published' : 'draft');
  return <form method="post" className="photo-form" aria-label={photo ? `Edit ${photo.title}` : 'Add a photo'} onSubmit={event => {
    event.preventDefault();
    if (saveDisabled) return;
    const data = new FormData(event.currentTarget);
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
        <input name="photo" type="file" accept={['.jpg', '.jpeg', '.png', 'image/jpeg', 'image/png', ...(directUploadEnabled ? rawFormats.map(format => '.' + format) : [])].join(',')} required
          aria-invalid={!!fileError} aria-describedby="new-photo-limit new-photo-error"
          onChange={event => void checkFile(event.currentTarget)}/>
        <small id="new-photo-limit">JPEG (.jpg or .jpeg) or PNG · up to {MAX_UPLOAD_MIB} MiB and 50 megapixels.
          {directUploadEnabled && ' Supported camera RAW files · up to 250 MiB. You can select a RAW file even if its name ends in .jpg or .jpeg. The shop checks the file and uses the recognised format.'} The shop creates the watermarked preview automatically. The original stays private.</small>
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
      {photo && <OriginalPhotoDetails photo={photo}/>}
      {photo && <label>Visibility<select name="status" value={visibility} onChange={event => setVisibility(event.target.value)}><option value="draft">Draft — hidden from gallery</option><option value="published">Published — preview visible in gallery</option></select></label>}
      <button className="primary-button" type="submit" disabled={saveDisabled}>{pending ? 'Saving…' : photo ? 'Save changes' : 'Upload and save draft'}</button>
    </fieldset>
    <p role="status" className="form-error">
      {pending ? uploadPhase : state.message}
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
