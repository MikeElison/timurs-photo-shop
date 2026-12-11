import { testOrigin } from './test-environment.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { db } from '../../lib/db';
import { hashToken, newToken } from '../../lib/security';
import { prices } from '../../lib/photos';
import { makePreview, removePhoto, storePhoto } from '../../lib/photo-storage';
import { captureFields } from '../../lib/photo-metadata';
import { readImageDetails } from '../../lib/read-photo-details';

const { encodeReply } = createRequire(import.meta.url)('next/dist/compiled/react-server-dom-turbopack/client.node');
const base = testOrigin;
after(() => db.end());

test('an older photo editor cannot overwrite a newer publication and price', async () => {
  const id = randomUUID(), email = `revision-${randomUUID()}@example.invalid`, token = newToken();
  const cookie = `timurs_admin=${token}`;
  const original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: 'teal' } })
    .withExif({ IFD0: { Make: 'Test camera', Model: 'Private camera model' } }).jpeg().toBuffer();
  const image = await makePreview(original);
  const capture = await readImageDetails(original, 'private.jpg');
  assert.deepEqual(capture.Model, { value: 'Private camera model', visible: false });
  assert.ok(!(await sharp(image.preview).metadata()).exif);
  const view = { q: 'Revision', visibility: 'draft', sort: 'edited', direction: 'oldest' };
  const query = new URLSearchParams(view).toString();
  const htmlQuery = query.replaceAll('&', '&amp;');
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(token), email]);
    await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,responsive_preview,capture_details,original_format)
      VALUES($1,'Revision fixture','Tests','Draft',$2,$3,$4,true,$5,'jpeg')`, [id, image.width, image.height, prices, capture]);
    const filtered = await fetch(`${base}/admin?${query}`, { headers: { Cookie: cookie } });
    const listing = await filtered.text();
    assert.ok(listing.includes(`href="/admin/photos/${id}?${htmlQuery}"`));
    assert.match(listing, /role="status" aria-atomic="true">Showing 1 matching photo on this page/);
    const page = await fetch(`${base}/admin/photos/${id}?${query}&page=2`, {headers:{Cookie:cookie}});
    assert.equal(page.status, 200);
    const editor = await page.text();
    assert.ok(editor.includes('name="revision" value="1"'));
    assert.ok(editor.includes(`href="/admin?${htmlQuery}&amp;page=2"`));
    assert.ok(editor.includes('name="page" value="2"'));
    assert.ok(editor.includes('Original file and camera details'));
    assert.ok(editor.includes('Private camera model'));
    const manifest = JSON.parse(await readFile('.next/dev/server/server-reference-manifest.json', 'utf8'));
    const action = Object.keys(manifest.node).find(key => manifest.node[key].exportedName === 'updatePhoto');
    assert.ok(action);
    async function save(revision: number, status: string, description: string, amount: string, returnView = {}) {
      const form = new FormData();
      for (const [name,value] of Object.entries({id,revision:String(revision),title:'Revision fixture',collection:'Tests',description,status,...returnView})) form.set(name,value);
      for (const currency of ['GBP','EUR','USD']) for (const licence of ['personal','commercial']) form.set(`${currency}-${licence}`, amount);
      const response = await fetch(`${base}/admin/photos/${id}`, {
        method:'POST',headers:{Origin:base,Cookie:cookie,'Next-Action':action!},body:await encodeReply([{message:''},form]),
      });
      assert.equal(response.status,200);
      return response;
    }
    async function assertPublished(response: Response, expected = '/admin?saved=published;replace') {
      assert.equal(response.headers.get('x-action-redirect'), expected);
      await response.body?.cancel();
    }
    const missingOriginal = await save(1,'published','Published now','2.00');
    assert.equal(missingOriginal.headers.get('x-action-redirect'), null);
    assert.match(await missingOriginal.text(), /This photo is still a draft/);
    await storePhoto(id, original, image.preview);
    const missingVariants = await save(1,'published','Published now','2.00');
    assert.equal(missingVariants.headers.get('x-action-redirect'), null);
    assert.match(await missingVariants.text(), /This photo is still a draft/);
    const blocked = (await db.query('SELECT published,revision FROM photos WHERE id=$1', [id])).rows[0];
    assert.deepEqual(blocked, { published: false, revision: 1 });
    await removePhoto(id);
    await storePhoto(id, original, image.preview, undefined, image.variants);
    await assertPublished(await save(1,'published','Published now','2.00',{ ...view, page: '2' }), `/admin?${query}&page=2&saved=published;replace`);
    const collection = await fetch(base + '/admin?saved=published', { headers: { Cookie: cookie } });
    assert.match(await collection.text(), /Saved and published to the gallery/);
    const firstDates = (await db.query('SELECT published_at,last_edited_at FROM photos WHERE id=$1', [id])).rows[0];
    assert.ok(firstDates.published_at instanceof Date);
    assert.deepEqual(firstDates.published_at, firstDates.last_edited_at);
    const stale = await save(1,'draft','Older tab edit','1.00');
    assert.equal(stale.headers.get('x-action-redirect'), null);
    assert.match(await stale.text(), /This photo changed since you opened it/);
    const saved = (await db.query('SELECT revision,published,description,prices,published_at,last_edited_at FROM photos WHERE id=$1',[id])).rows[0];
    assert.equal(saved.revision,2);
    assert.equal(saved.published,true);
    assert.equal(saved.description,'Published now');
    assert.equal(saved.prices.GBP.personal,200);
    assert.deepEqual(saved.last_edited_at, firstDates.last_edited_at);
    const detailEdits = Object.fromEntries(captureFields.map(([key]) => ['capture-' + key, capture[key]?.value ?? '']));
    await assertPublished(await save(2,'published','Intentional follow-up edit','2.00', {
      ...detailEdits, editCaptureDetails: '1', 'capture-Make': 'Edited camera maker', 'show-Make': '1',
      editOriginalSpecs: '1', 'hide-original-format': '1',
    }));
    const publicPhoto = await (await fetch(`${base}/photos/photo-${id}`)).text();
    assert.match(publicPhoto, /Edited camera maker/);
    assert.doesNotMatch(publicPhoto, /Private camera model|private\.jpg|File format/);
    const edited = (await db.query('SELECT revision,published_at,last_edited_at FROM photos WHERE id=$1',[id])).rows[0];
    assert.equal(edited.revision,3);
    assert.deepEqual(edited.published_at, firstDates.published_at);
    assert.ok(edited.last_edited_at > firstDates.last_edited_at);
    const unpublished = await fetch(base + '/admin/photos/unpublish', {
      method: 'POST', redirect: 'manual', headers: { Origin: base, Cookie: cookie },
      body: new URLSearchParams({ photoId: id, revision: '3', sort: 'edited', direction: 'oldest' }),
    });
    assert.equal(unpublished.status, 303);
    assert.equal(new URL(unpublished.headers.get('location')!).searchParams.get('sort'), 'edited');
    assert.equal(new URL(unpublished.headers.get('location')!).searchParams.get('direction'), 'oldest');
    const draft = (await db.query('SELECT published,published_at,last_edited_at FROM photos WHERE id=$1',[id])).rows[0];
    assert.equal(draft.published, false);
    assert.deepEqual(draft.published_at, firstDates.published_at);
    assert.ok(draft.last_edited_at > edited.last_edited_at);
    await assertPublished(await save(4,'published','Back on sale','2.00'));
    const republished = (await db.query('SELECT published_at,last_edited_at FROM photos WHERE id=$1',[id])).rows[0];
    assert.ok(republished.published_at > firstDates.published_at);
    assert.deepEqual(republished.published_at, republished.last_edited_at);
  } finally {
    await db.query('DELETE FROM photos WHERE id=$1',[id]);
    await db.query('DELETE FROM administrators WHERE email=$1',[email]);
    await removePhoto(id);
  }
});
