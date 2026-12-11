import { captureFields, originalSpecs } from '../lib/photo-metadata';
import type { Photo } from '../lib/photos';

export default function OriginalPhotoDetails({ photo }: { photo: Photo }) {
  const specs = originalSpecs(photo);
  return <details className="original-photo-details">
    <summary>Original file and camera details</summary>
    <p>Choose what appears on the public photo page. The watermarked preview contains no camera metadata. Buyers receive the original file as uploaded, including any metadata embedded in it.</p>
    {specs.length > 0 && <fieldset>
      <legend>File specifications</legend>
      <input type="hidden" name="editOriginalSpecs" value="1"/>
      <p>These values describe the original file. You can hide any of them from buyers.</p>
      {specs.map(({ key, label, value }) => <label key={key} className="photo-details-toggle">
        <input name={'hide-original-' + key} type="checkbox" value="1" defaultChecked={photo.hiddenOriginalSpecs?.includes(key)}/>
        <span>Hide {label.toLowerCase()} <small>{value}</small></span>
      </label>)}
    </fieldset>}
    <fieldset>
      <legend>Capture and file metadata</legend>
      <p>Edit or add details here. Tick the checkbox next to a value to show it to buyers.</p>
      <input type="hidden" name="editCaptureDetails" value="1"/>
      <div className="capture-details-grid">
        {captureFields.map(([key, label]) => <div key={key}>
          <label>{label}<input name={'capture-' + key} maxLength={200} defaultValue={photo.captureDetails?.[key]?.value}/></label>
          <label className="photo-details-toggle"><input name={'show-' + key} type="checkbox" value="1" defaultChecked={photo.captureDetails?.[key]?.visible}/>
            Show {label.toLowerCase()} to buyers</label>
        </div>)}
      </div>
    </fieldset>
  </details>;
}
