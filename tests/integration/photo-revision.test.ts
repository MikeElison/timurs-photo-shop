import { testOrigin } from './test-environment.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { db } from '../../lib/db';
import { hashToken, newToken } from '../../lib/security';
import { prices } from '../../lib/photos';

const { encodeReply } = createRequire(import.meta.url)('next/dist/compiled/react-server-dom-turbopack/client.node');
const base = testOrigin;
after(() => db.end());

test('an older photo editor cannot overwrite a newer publication and price', async () => {
  const id = randomUUID(), email = `revision-${randomUUID()}@example.invalid`, token = newToken();
  const cookie = `timurs_admin=${token}`;
  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')", [hashToken(token), email]);
    await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices)
      VALUES($1,'Revision fixture','Tests','Draft',360,180,$2)`, [id, prices]);
    const page = await fetch(`${base}/admin/photos/${id}`, {headers:{Cookie:cookie}});
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes('name="revision" value="1"'));
    const manifest = JSON.parse(await readFile('.next/dev/server/server-reference-manifest.json', 'utf8'));
    const action = Object.keys(manifest.node).find(key => manifest.node[key].exportedName === 'updatePhoto');
    assert.ok(action);
    async function save(revision: number, status: string, description: string, amount: string) {
      const form = new FormData();
      for (const [name,value] of Object.entries({id,revision:String(revision),title:'Revision fixture',collection:'Tests',description,status})) form.set(name,value);
      for (const currency of ['GBP','EUR','USD']) for (const licence of ['personal','commercial']) form.set(`${currency}-${licence}`, amount);
      const response = await fetch(`${base}/admin/photos/${id}`, {
        method:'POST',headers:{Origin:base,Cookie:cookie,'Next-Action':action!},body:await encodeReply([{message:''},form]),
      });
      assert.equal(response.status,200);
      return response;
    }
    async function assertPublished(response: Response) {
      assert.equal(response.headers.get('x-action-redirect'), '/admin?saved=published;replace');
      await response.body?.cancel();
    }
    await assertPublished(await save(1,'published','Published now','2.00'));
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
    await assertPublished(await save(2,'published','Intentional follow-up edit','2.00'));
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
  }
});
