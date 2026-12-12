import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../../lib/db';
import { galleryPhotos, listAdminPhotos, listUploaded } from '../../lib/catalog';
import { listAdminOrderPage, orderFilters } from '../../lib/admin-orders';
import { customerPurchases } from '../../lib/customers';
import { listOutboxPage } from '../../lib/mail-status';
import { hashToken, newToken } from '../../lib/security';
import { ADMIN_PHOTO_PAGE_SIZE, GALLERY_PAGE_SIZE, ORDER_PAGE_SIZE } from '../../lib/pagination';
import { prices } from '../../lib/photos';
import sharp from 'sharp';
import { makePreview, storePhoto, removePhoto } from '../../lib/photo-storage';
const base=testOrigin;
after(async()=>{await db.end();});

test('each admin page reads its rows and total in one statement, including beyond the last page', async ({ mock }) => {
  const photo = randomUUID(), order = randomUUID(), mail = randomUUID();
  const email = `page-snapshot-${photo}@example.invalid`;
  try {
    await db.query("INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES($1,$2,'Tests','Draft',100,100,$3)",
      [photo, photo, prices]);
    await db.query("INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount) VALUES($1,$2,$3,'Fixture','personal','Test','GBP',100)",
      [order, photo, email]);
    await db.query("INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body) VALUES($1,$2,$3,'Fixture','Test')", [mail, mail, email]);

    const reads = mock.method(db, 'query');
    try {
      const pages = [
        { id: photo, list: (page: number) => listAdminPhotos(page, ADMIN_PHOTO_PAGE_SIZE, { q: photo }) },
        { id: order, list: (page: number) => listAdminOrderPage(orderFilters({ q: email }), page) },
        { id: mail, list: (page: number) => listOutboxPage(email, page, false) },
      ];
      for (const { id, list } of pages) {
        const before = reads.mock.callCount();
        const populated = await list(1);
        assert.equal(reads.mock.callCount(), before + 1);
        assert.equal(populated.total, 1);
        assert.deepEqual(populated.items.map(item => item.id), [id]);
        const empty = await list(2);
        assert.equal(reads.mock.callCount(), before + 2);
        assert.equal(empty.total, 1);
        assert.deepEqual(empty.items, []);
      }
    } finally { reads.mock.restore(); }
  } finally {
    await db.query('DELETE FROM email_outbox WHERE id=$1', [mail]);
    await db.query('DELETE FROM orders WHERE id=$1', [order]);
    await db.query('DELETE FROM photos WHERE id=$1', [photo]);
  }
});

test('public gallery pages are bounded and publication changes are visible on the next request',async()=>{
 const previous=process.env.LOCAL_CATALOG;process.env.LOCAL_CATALOG='1';
 const ids:string[]=Array.from({length:GALLERY_PAGE_SIZE+1},()=>randomUUID());
 const original=await sharp({create:{width:360,height:180,channels:3,background:'teal'}}).png().toBuffer();
 const {preview}=await makePreview(original);
 try {
  for(const id of ids) await storePhoto(id,original,preview);
  await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,published)
    SELECT id,'PUBLIC REVIEW FIXTURE — synthetic illustration','Tests','Disposable test artwork, not photography',360,180,$2,true FROM unnest($1::uuid[]) id`,[ids,prices]);
  const first=await galleryPhotos(1),second=await galleryPhotos(2);
  assert.equal(first.items.length,GALLERY_PAGE_SIZE);assert.equal(first.hasNext,true);
  assert.ok(first.items.every(photo=>!photo.sample));
  const total=(await db.query('SELECT count(*)::int AS count FROM photos WHERE published=true')).rows[0].count;
  const lastPage=Math.ceil(total/GALLERY_PAGE_SIZE),last=await galleryPhotos(lastPage);
  assert.equal(last.hasNext,false);assert.equal(last.items.filter(photo=>photo.sample).length,3);
  const slugs=[...first.items,...second.items].filter(photo=>!photo.sample).map(photo=>photo.slug);
  assert.equal(new Set(slugs).size,slugs.length);
  assert.ok(ids.every(id=>slugs.includes(`photo-${id}`)));
  assert.equal((await galleryPhotos(lastPage+1)).items.length,0);
  const html=await (await fetch(base+'/?page=1')).text();
  assert.ok(html.includes('Next page'));assert.ok(html.includes('loading="lazy"'));
  assert.equal((await fetch(`${base}/photos/photo-${ids[0]}`)).status,200);
  await db.query('UPDATE photos SET published=false WHERE id=$1',[ids[0]]);
  const hidden=await (await fetch(`${base}/photos/photo-${ids[0]}`)).text();
  assert.ok(hidden.includes('Photo not found.'));assert.ok(!hidden.includes('PUBLIC REVIEW FIXTURE'));
  assert.equal((await fetch(`${base}/previews/${ids[0]}`,{redirect:'manual'})).status,307);
 } finally {
  await db.query('DELETE FROM photos WHERE id=ANY($1)',[ids]);
  for(const id of ids)await removePhoto(id);
  if(previous===undefined)delete process.env.LOCAL_CATALOG;else process.env.LOCAL_CATALOG=previous;
 }
});
test('paged catalogue and verified history stay bounded, ordered and private', async () => {
 const previousCatalogue=process.env.LOCAL_CATALOG;process.env.LOCAL_CATALOG='1';
 const photoIds:string[]=Array.from({length:ADMIN_PHOTO_PAGE_SIZE+1},()=>randomUUID());
 const email=`pages-${randomUUID()}@example.invalid`,other=`other-pages-${randomUUID()}@example.invalid`;
 const session=newToken(),adminSession=newToken();
 try {
  // Draft-only fixtures avoid putting test images in the public gallery.
  await db.query(`INSERT INTO photos(id,title,collection,description,width,height,prices,created_at)
    SELECT id,'Pagination fixture','Tests','Disposable draft fixture',360,180,$2,now()+interval '1 second' FROM unnest($1::uuid[]) id`,[photoIds,prices]);
  const first=await listUploaded(false,1,ADMIN_PHOTO_PAGE_SIZE),second=await listUploaded(false,2,ADMIN_PHOTO_PAGE_SIZE);
  assert.equal(first.items.length,ADMIN_PHOTO_PAGE_SIZE);assert.equal(first.hasNext,true);
  assert.ok(first.items.every(row=>photoIds.includes(row.id)));
  assert.equal(new Set([...first.items,...second.items].map(row=>row.id)).size,first.items.length+second.items.length);
  assert.ok([...first.items,...second.items].some(row=>row.id===photoIds[photoIds.length-1]));
  assert.ok((await listUploaded(true,1)).items.every(row=>!photoIds.includes(row.id)));
  await db.query('INSERT INTO administrators(email) VALUES($1)',[email]);
  await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '5 minutes')",[hashToken(adminSession),email]);
  const adminHtml=await (await fetch(base+'/admin',{headers:{Cookie:`timurs_admin=${adminSession}`}})).text();
  assert.equal((adminHtml.match(/class="admin-photo"/g)??[]).length,ADMIN_PHOTO_PAGE_SIZE);
  assert.ok(adminHtml.includes('Next page'));
  assert.match(adminHtml, /Page 1 of 2/);
  assert.ok(adminHtml.includes(`>${photoIds.length} photos</p>`));
  assert.match(adminHtml, /aria-label="Page 1" aria-current="page"/);
  assert.ok(!adminHtml.includes('class="photo-form"'));
  assert.ok(adminHtml.includes('aria-label="Edit Pagination fixture"'));
  // Pin an older published item, then add a newer one to the public collection.
  await db.query('UPDATE photos SET published=true WHERE id=$1', [photoIds[0]]);
  const lead = (id: string, choice: string) => fetch(base + '/admin/lead-photo', {
    method: 'POST', redirect: 'manual', headers: { Cookie: `timurs_admin=${adminSession}`, Origin: base },
    body: new URLSearchParams({ photoId: id, choice, sort: 'published', direction: 'oldest' }),
  });
  const leadRedirect = new URL((await lead(photoIds[0], 'set')).headers.get('location')!);
  assert.equal(leadRedirect.searchParams.get('lead'), 'set');
  assert.equal(leadRedirect.searchParams.get('direction'), 'oldest');
  await db.query("UPDATE photos SET published=true,created_at=now()+interval '2 seconds' WHERE id=$1", [photoIds[1]]);
  const filteredHtml = await (await fetch(base + '/admin?q=pagINation&visibility=published', {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  })).text();
  assert.equal((filteredHtml.match(/class="admin-photo"/g) ?? []).length, 2);
  assert.match(filteredHtml, />2 matching photos<\/p>/);
  assert.doesNotMatch(filteredHtml, /class="pagination numbered-pagination"/);
  const pinnedCard = filteredHtml.split('<article class="admin-photo"').slice(1)
    .find(card => card.includes('/admin/photos/' + photoIds[0]));
  assert.match(pinnedCard ?? '', /class="admin-photo-lead">Lead photo<\/strong>/);
  const drafts = await (await fetch(base + '/admin?visibility=draft', {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  })).text();
  assert.match(drafts, /<strong>Lead photo<\/strong>/);
  assert.doesNotMatch(drafts, /class="admin-photo-lead"/);
  await db.query("UPDATE photos SET published_at='2026-06-01T10:00:00Z',last_edited_at='2026-06-01T10:00:00Z' WHERE id=$1", [photoIds[0]]);
  await db.query("UPDATE photos SET published_at='2026-06-02T10:00:00Z' WHERE id=$1", [photoIds[1]]);
  await db.query("UPDATE photos SET last_edited_at=now()+interval '1 day' WHERE id=$1", [photoIds[2]]);
  const sortedPublication = await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { sort: 'published' });
  assert.deepEqual(sortedPublication.items.slice(0, 2).map(photo => photo.id), photoIds.slice(0, 2));
  const sortedEdited = await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { sort: 'edited' });
  assert.deepEqual(sortedEdited.items.slice(0, 2).map(photo => photo.id), [photoIds[0], photoIds[2]]);
  assert.ok(!(await listUploaded(false, 2, ADMIN_PHOTO_PAGE_SIZE, { sort: 'edited' })).items.some(photo => photo.id === photoIds[0]));
  await db.query(`UPDATE photos SET created_at=now()-interval '2 days',
    published_at='2026-05-01T10:00:00Z',last_edited_at='2026-05-01T10:00:00Z' WHERE id=$1`, [photoIds[3]]);
  await db.query(`UPDATE photos SET created_at=now()-interval '3 days',last_edited_at=NULL WHERE id=$1`, [photoIds[4]]);
  const oldestUploaded = await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { direction: 'oldest' });
  assert.deepEqual(oldestUploaded.items.slice(0, 3).map(photo => photo.id), [photoIds[0], photoIds[4], photoIds[3]]);
  const publication = await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { sort: 'published', direction: 'oldest' });
  assert.deepEqual(publication.items.slice(0, 3).map(photo => photo.id), [photoIds[0], photoIds[3], photoIds[1]]);
  assert.ok(publication.items.slice(3).every(photo => photo.publishedAt === null));
  for (const direction of ['oldest', 'newest']) {
    const edited = await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { sort: 'edited', direction });
    assert.deepEqual(edited.items.slice(0, 2).map(photo => photo.id), [photoIds[0], direction === 'oldest' ? photoIds[3] : photoIds[2]]);
    const lastPage = await listUploaded(false, 2, ADMIN_PHOTO_PAGE_SIZE, { sort: 'edited', direction });
    assert.deepEqual(lastPage.items.map(photo => photo.id), [photoIds[4]]);
  }
  const collectionQuery = 'q=Pagination&sort=published&direction=oldest';
  const oldestHtml = await (await fetch(base + '/admin?' + collectionQuery, {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  })).text();
  assert.match(oldestHtml, /aria-label="Page 2"[^>]+href="\/admin\?q=Pagination&amp;sort=published&amp;direction=oldest&amp;page=2"/);
  const lastCollectionPage = await fetch(base + '/admin?' + collectionQuery + '&page=2', {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  });
  const lastCollectionHtml = await lastCollectionPage.text();
  assert.match(lastCollectionHtml, /Page 2 of 2/);
  assert.ok(lastCollectionHtml.includes(`>${photoIds.length} matching photos</p>`));
  const noPhotos = await (await fetch(base + '/admin?q=missing-pagination-fixture', {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  })).text();
  assert.match(noPhotos, />0 matching photos<\/p>/);
  assert.doesNotMatch(lastCollectionHtml, /Next page/);
  assert.equal((await galleryPhotos()).items[0].slug, `photo-${photoIds[0]}`);
  assert.match((await lead(photoIds[2], 'set')).headers.get('location') ?? '', /lead=unavailable/);
  assert.equal((await galleryPhotos()).items[0].slug, `photo-${photoIds[0]}`);
  assert.match((await lead(photoIds[0], 'clear')).headers.get('location') ?? '', /lead=cleared/);
  assert.equal((await galleryPhotos()).items[0].slug, `photo-${photoIds[1]}`);
  assert.equal((await listUploaded(false, 1, ADMIN_PHOTO_PAGE_SIZE, { sort: 'edited' })).items[0].id, photoIds[1]);
  const automatic = await (await fetch(base + '/admin?visibility=published', {
    headers: { Cookie: 'timurs_admin=' + adminSession },
  })).text();
  const automaticCard = automatic.split('<article class="admin-photo"').slice(1)
    .find(card => card.includes('/admin/photos/' + photoIds[1]));
  assert.match(automaticCard ?? '', /class="admin-photo-lead">Automatic lead photo<\/strong>/);
  await db.query('UPDATE photos SET published=false WHERE id=ANY($1)', [photoIds]);
  await db.query('INSERT INTO customer_accounts(email) VALUES($1)',[email]);
  await db.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,'account',now()+interval '5 minutes')",[hashToken(session),email]);
  const ids=Array.from({length:ORDER_PAGE_SIZE+1},()=>randomUUID());
  for(const [index,id] of ids.entries()) await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,buyer_label)
    VALUES($1,$2,$3,'Paged purchase snapshot','personal','TEST licence','GBP',1500,'paid',now()+$4*interval '1 second','returning_guest')`,[id,photoIds[0],email,index]);
  await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at)
    VALUES($1,$2,$3,'Other buyer secret','personal','TEST licence','GBP',1500,'paid',now())`,[randomUUID(),photoIds[0],other]);
  const archivedId = randomUUID();
  await db.query("UPDATE photos SET retired_at=now(),files_removed_at=now() WHERE id=$1", [photoIds[2]]);
  await db.query(`INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status,paid_at,archived_at)
    VALUES($1,$2,$3,'Archived test purchase','personal','TEST licence','GBP',1500,'paid',now()-interval '1 day',now())`,
    [archivedId, photoIds[2], email]);
  const headers = { Cookie: 'timurs_admin=' + adminSession };
  const allOrders = await (await fetch(base + '/admin/orders', { headers })).text();
  assert.ok(allOrders.includes(`>${ids.length + 1} orders</p>`));
  const orderQuery = `q=${encodeURIComponent(email)}&buyer=returning_guest`;
  const matchingOrders = await (await fetch(base + '/admin/orders?' + orderQuery, { headers })).text();
  assert.match(matchingOrders, /Page 1 of 2/);
  assert.ok(matchingOrders.includes(`href="/admin/orders?${orderQuery.replace('&', '&amp;')}&amp;page=2"`));
  const finalOrders = await fetch(base + '/admin/orders?' + orderQuery + '&page=2', { headers });
  const finalOrdersHtml = await finalOrders.text();
  assert.match(finalOrdersHtml, /Page 2 of 2/);
  assert.ok(finalOrdersHtml.includes(`>${ids.length} matching orders</p>`));
  assert.equal((finalOrdersHtml.match(/class="catalogue-message order-record"/g) ?? []).length, 1);
  const attention = await (await fetch(base + '/admin/orders?' + orderQuery + '&filter=attention', { headers })).text();
  assert.doesNotMatch(attention, /class="pagination numbered-pagination"/);
  const byReference = await (await fetch(base + '/admin/orders?q=' + ids[0], { headers })).text();
  assert.ok(byReference.includes(ids[0]));
  assert.ok(!byReference.includes(ids[1]));
  const archived = await (await fetch(base + '/admin/orders?q=' + archivedId, { headers })).text();
  assert.match(archived, />0 matching orders<\/p>/);
  assert.doesNotMatch(archived, /Archived test purchase/);
  const byEmail = await (await fetch(base + '/admin/orders?q=' + encodeURIComponent(other.toUpperCase()), { headers })).text();
  assert.ok(byEmail.includes('Other buyer secret'));
  assert.ok(!byEmail.includes('Paged purchase snapshot'));
  const history=await customerPurchases(session),older=await customerPurchases(session,2);
  assert.equal(history?.orders.length,ORDER_PAGE_SIZE);assert.equal(history?.hasNext,true);
  assert.equal(older?.orders.length,1);assert.equal(older?.hasNext,false);
  assert.equal(new Set([...history!.orders,...older!.orders].map(row=>row.id)).size,ids.length);
  const html=await (await fetch(base+'/account?page=2',{headers:{Cookie:`timurs_customer=${session}`}})).text();
  assert.ok(html.includes(older!.orders[0].id));assert.ok(html.includes('Previous page'));
  assert.ok(!html.includes('Other buyer secret'));
  assert.ok(!html.includes('Archived test purchase'));
  const missing=await (await fetch(`${base}/purchases/access?token=${newToken()}`)).text();
  assert.ok(missing.includes('This purchase link can’t be used'));assert.ok(missing.includes('/purchases/recover'));
 } finally {
  await db.query('DELETE FROM orders WHERE photo_id=ANY($1)',[photoIds]);
  await db.query('DELETE FROM photos WHERE id=ANY($1)',[photoIds]);
  await db.query('DELETE FROM customer_sessions WHERE email=$1',[email]);
  await db.query('DELETE FROM customer_accounts WHERE email=$1',[email]);
  await db.query('DELETE FROM administrators WHERE email=$1',[email]);
  if(previousCatalogue===undefined)delete process.env.LOCAL_CATALOG;else process.env.LOCAL_CATALOG=previousCatalogue;
 }
});
