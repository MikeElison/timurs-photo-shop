import { testOrigin } from './test-environment.mjs';
import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile,unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type Stripe from 'stripe';
import { db } from '../../lib/db';
import { requestAdminLogin,redeemAdminLogin } from '../../lib/auth';
import { fulfilSession,purchaseByToken,issueDownload } from '../../lib/orders';
import { downloadEntitlement } from '../../lib/download-entitlement';
import { hashToken,newToken } from '../../lib/security';
import { storePhoto,removePhoto } from '../../lib/photo-storage';
import { deliverOutbox } from '../../lib/outbox';
const base=testOrigin;
after(async()=>{await db.end();});
test('verified paid Checkout recovers a missing session binding and failed response without duplicate access', async () => {
 const photoId=randomUUID(),email=`recovery-${randomUUID()}@example.invalid`;
 try {
  await db.query('INSERT INTO photos(id,title,collection,description,width,height,prices) VALUES($1,$2,$3,$4,360,180,$5)',[photoId,'Checkout recovery fixture','Tests','Disposable fixture',{}]);
  for(const status of ['pending','checkout_failed']) {
   const orderId=randomUUID(),sessionId=`cs_test_${randomUUID()}`;
   await db.query('INSERT INTO orders(id,photo_id,email,photo_title,licence,licence_terms,currency,amount,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[orderId,photoId,email,'Paid snapshot','personal','TEST recovery licence','GBP',1500,status]);
   const session={id:sessionId,livemode:false,mode:'payment',payment_status:'paid',metadata:{order_id:orderId},client_reference_id:orderId,amount_total:1500,currency:'gbp'} as unknown as Stripe.Checkout.Session;
   for(const bad of [{...session,client_reference_id:randomUUID()},{...session,client_reference_id:null},{...session,amount_total:1},{...session,currency:'eur'},{...session,payment_status:'unpaid'}]) await assert.rejects(fulfilSession(bad as Stripe.Checkout.Session));
   assert.equal((await db.query('SELECT status FROM orders WHERE id=$1',[orderId])).rows[0].status,status);
   await Promise.all([fulfilSession(session),fulfilSession(session)]);
   const order=(await db.query('SELECT status,stripe_session_id,amount FROM orders WHERE id=$1',[orderId])).rows[0];
   assert.equal(order.status,'paid');assert.equal(order.stripe_session_id,sessionId);assert.equal(order.amount,1500);
   assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE dedupe_key=$1',[`purchase:${orderId}`])).rowCount,1);
   await assert.rejects(fulfilSession({...session,id:`cs_test_${randomUUID()}`} as Stripe.Checkout.Session));
  }
 } finally {
  const messages=await db.query('DELETE FROM email_outbox WHERE recipient=$1 RETURNING id',[email]);
  for(const message of messages.rows) await unlink(path.join('.local-data/mail',`${message.id}.txt`)).catch(()=>{});
  await db.query('DELETE FROM orders WHERE photo_id=$1',[photoId]);
  await db.query('DELETE FROM photos WHERE id=$1',[photoId]);
 }
});
test('admin links are allowlisted, single-use, expiring; sessions protect pages and logout revokes them',async()=>{
 const email=`review-${randomUUID()}@example.invalid`;
 let cookie='';const mailIds:string[]=[];
 try{
  for(const route of ['/admin','/admin/orders','/admin/mail']){const response=await fetch(base+route,{redirect:'manual'});assert.equal(response.status,307);assert.ok(response.headers.get('location')?.includes('/admin/sign-in'));}
  await requestAdminLogin(email);assert.equal((await db.query('SELECT 1 FROM email_outbox WHERE recipient=$1',[email])).rowCount,0);
  await db.query('INSERT INTO administrators(email) VALUES($1)',[email]);
  await requestAdminLogin(email);
  const messages=await db.query('SELECT id,body FROM email_outbox WHERE recipient=$1',[email]);mailIds.push(...messages.rows.map(row=>row.id));
  assert.match(messages.rows[0].body, /\/admin\/sign-in#token=/);
  const token=messages.rows[0].body.match(/token=([a-f0-9]{64})/)[1];
  const before=await fetch(`${base}/admin/sign-in?token=${token}`);assert.equal(before.status,200);
  const confirmations=await Promise.all([redeemAdminLogin(token),redeemAdminLogin(token)]);assert.equal(confirmations.filter(Boolean).length,1);
  cookie=`timurs_admin=${confirmations.find(Boolean)}`;
  const httpToken=newToken();await db.query("INSERT INTO admin_login_tokens(token_hash,email,expires_at) VALUES($1,$2,now()+interval '10 minutes')",[hashToken(httpToken),email]);
  const confirmation=await fetch(base+'/auth/verify',{method:'POST',headers:{Origin:base,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:httpToken}),redirect:'manual'});
  assert.equal(confirmation.status,303);const setCookie=confirmation.headers.get('set-cookie')!;
  assert.ok(setCookie.includes('HttpOnly'));assert.ok(setCookie.includes('SameSite=strict'));
  cookie=setCookie.split(';')[0];
  const replay=await fetch(base+'/auth/verify',{method:'POST',headers:{Origin:base,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:httpToken}),redirect:'manual'});
  assert.ok(replay.headers.get('location')?.includes('message=invalid'));
  const admin=await fetch(base+'/admin',{headers:{Cookie:cookie}});assert.equal(admin.status,200);assert.ok((await admin.text()).includes('Your collection'));
  const expired=newToken();await db.query("INSERT INTO admin_login_tokens(token_hash,email,expires_at) VALUES($1,$2,now()-interval '1 second')",[hashToken(expired),email]);assert.equal(await redeemAdminLogin(expired),undefined);
  const logout=await fetch(base+'/auth/logout',{method:'POST',headers:{Cookie:cookie,Origin:base},redirect:'manual'});assert.equal(logout.status,303);
  assert.equal((await fetch(base+'/admin',{headers:{Cookie:cookie},redirect:'manual'})).status,307);
 }finally{await db.query('DELETE FROM email_outbox WHERE recipient=$1',[email]);await db.query('DELETE FROM administrators WHERE email=$1',[email]);for(const id of mailIds)await unlink(path.join('.local-data/mail',`${id}.txt`)).catch(()=>{});}
});
test('paid-test fulfillment is idempotent; unpaid/tampered orders cannot download; originals require an expiring entitlement',async()=>{
 const photoId=randomUUID(),orderId=randomUUID(),email=`buyer-${randomUUID()}@example.invalid`,sessionId=`cs_test_${randomUUID()}`;
 const original=await sharp({create:{width:360,height:180,channels:3,background:'navy'}}).png().toBuffer();
 const session={id:sessionId,livemode:false,mode:'payment',payment_status:'paid',metadata:{order_id:orderId},amount_total:1729,currency:'gbp'} as unknown as Stripe.Checkout.Session;
 let mailId:string|undefined;
 const adminToken=newToken();
 try{
  await storePhoto(photoId,original,Buffer.from('synthetic preview'));
  await db.query('INSERT INTO photos(id,title,collection,description,width,height,prices,published) VALUES($1,$2,$3,$4,360,180,$5,true)',[photoId,'Disposable purchase regression','Tests','Synthetic fixture',{GBP:{personal:1729,commercial:6500},EUR:{personal:1800,commercial:7800},USD:{personal:2000,commercial:8500}}]);
  await db.query('INSERT INTO orders(id,photo_id,email,photo_title,photo_collection,licence,licence_terms,currency,amount,stripe_session_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[orderId,photoId,email,'Original title snapshot','Tests','personal','Original licence snapshot','GBP',1729,sessionId]);
  await db.query("UPDATE photos SET collection='Renamed collection' WHERE id=$1", [photoId]);
  for(const bad of [{...session,livemode:true},{...session,payment_status:'unpaid'},{...session,amount_total:1},{...session,currency:'usd'},{...session,metadata:{order_id:randomUUID()}}])await assert.rejects(fulfilSession(bad as Stripe.Checkout.Session));
  assert.equal((await db.query('SELECT status FROM orders WHERE id=$1',[orderId])).rows[0].status,'pending');
  assert.equal(await purchaseByToken(newToken()),undefined);assert.equal(await issueDownload(newToken()),undefined);
  await Promise.all([fulfilSession(session),fulfilSession(session)]);
  const messages=await db.query('SELECT id,body FROM email_outbox WHERE recipient=$1',[email]);assert.equal(messages.rowCount,1);mailId=messages.rows[0].id;
  const token=messages.rows[0].body.match(/token=([a-f0-9]{64})/)[1];
  assert.match(messages.rows[0].body, /Purchased: .+ GMT/);
  assert.match(messages.rows[0].body, /\/purchases\/access#token=/);
  await deliverOutbox({messageId:mailId});await deliverOutbox({messageId:mailId});
  const localMail=await readFile(path.join('.local-data/mail',`${mailId}.txt`),'utf8');
  assert.ok(localMail.includes(token));assert.match(localMail,/\nDate: .+ GMT\n/);
  assert.match(localMail,/\nPhoto: Original title snapshot\nCollection: Tests\n/);
  assert.doesNotMatch(localMail,/Renamed collection/);
  assert.match(localMail,/\nAttachment: .+\.pdf/);
  const pdf = await readFile(path.join('.local-data/mail',`${mailId}.pdf`));
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  const receiptUrl = `${base}/admin/mail/receipt/${mailId}`;
  assert.equal((await fetch(receiptUrl, { redirect: 'manual' })).status, 307);
  await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
  await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '10 minutes')", [hashToken(adminToken),email]);
  const savedPdf = await fetch(receiptUrl, { headers: { Cookie: `timurs_admin=${adminToken}` } });
  assert.equal(savedPdf.status, 200);
  assert.equal(savedPdf.headers.get('cache-control'), 'private, no-store');
  assert.equal(savedPdf.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await savedPdf.arrayBuffer()), pdf);
  await db.query("UPDATE photos SET title='Changed title',prices='{}'::jsonb,revision=revision+1 WHERE id=$1",[photoId]);
  const order=await purchaseByToken(token);assert.equal(order.photo_title,'Original title snapshot');assert.equal(order.amount,1729);assert.equal(order.licence_terms,'Original licence snapshot');
  const details = (origin = base) => fetch(`${base}/purchases/access/details`, {method:'POST',headers:{Origin:origin},body:new URLSearchParams({token})});
  const receipt = await details();assert.equal(receipt.status,200);assert.equal(receipt.headers.get('cache-control'),'private, no-store');assert.deepEqual(await receipt.json(),order);
  assert.equal((await details('https://example.invalid')).status,403);
  assert.ok((await (await fetch(`${base}/purchases/access?token=${token}`)).text()).includes('Original title snapshot'));
  const download=await issueDownload(token);assert.ok(download);assert.ok(await downloadEntitlement(download));
  const previewUrl = `${base}/previews/${photoId}`;
  assert.equal((await fetch(previewUrl, { redirect: 'manual' })).status, 200);
  const unpublish = (revision: string, cookie?: string) => fetch(`${base}/admin/photos/unpublish`, {
    method: 'POST', redirect: 'manual', headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) },
    body: new URLSearchParams({ photoId, revision, page: '2' }),
  });
  const adminCookie = `timurs_admin=${adminToken}`;
  assert.equal((await unpublish('2')).status, 307);
  assert.match((await unpublish('1', adminCookie)).headers.get('location') ?? '', /unpublish=changed/);
  assert.equal((await fetch(previewUrl, { redirect: 'manual' })).status, 200);
  const unpublished = await unpublish('2', adminCookie);
  assert.equal(unpublished.status, 303);
  assert.equal(unpublished.headers.get('location'), `${base}/admin?page=2&unpublish=done`);
  const photo = (await db.query('SELECT published,featured,revision FROM photos WHERE id=$1', [photoId])).rows[0];
  assert.deepEqual(photo, { published: false, featured: false, revision: 3 });
  assert.equal((await fetch(previewUrl, { redirect: 'manual' })).status, 307);
  assert.equal((await fetch(previewUrl, { headers: { Cookie: adminCookie }, redirect: 'manual' })).status, 200);
  assert.match(await (await fetch(`${base}/photos/photo-${photoId}`)).text(), /Photo not found\./);
  const response=await fetch(`${base}/downloads/${download}`);assert.equal(response.status,200,response.status===200?'':await response.clone().text());assert.equal(response.headers.get('cache-control'),'private, no-store, no-transform');assert.ok(response.headers.get('content-disposition')?.startsWith('attachment;'));assert.deepEqual(Buffer.from(await response.arrayBuffer()),original);
  assert.equal((await fetch(`${base}/downloads/${newToken()}`)).status,404);
  await db.query("UPDATE download_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[hashToken(download!)]);assert.equal(await downloadEntitlement(download),undefined);assert.equal((await fetch(`${base}/downloads/${download}`)).status,404);
  const again=await issueDownload(token);assert.ok(again);assert.notEqual(again,download);
  assert.deepEqual(Buffer.from(await (await fetch(`${base}/downloads/${again}`)).arrayBuffer()), original);
  await db.query("UPDATE orders SET status='pending' WHERE id=$1",[orderId]);assert.equal(await downloadEntitlement(again),undefined);assert.equal(await purchaseByToken(token),undefined);
  await db.query("UPDATE orders SET status='paid',access_expires_at=now()-interval '1 second' WHERE id=$1",[orderId]);assert.equal(await issueDownload(token),undefined);assert.equal(await purchaseByToken(token),undefined);
  assert.equal((await details()).status,404);
 }finally{await db.query('DELETE FROM email_outbox WHERE recipient=$1',[email]);await db.query('DELETE FROM administrators WHERE email=$1',[email]);await db.query('DELETE FROM download_tokens WHERE order_id=$1',[orderId]);await db.query('DELETE FROM orders WHERE id=$1',[orderId]);await db.query('DELETE FROM photos WHERE id=$1',[photoId]);await removePhoto(photoId);if(mailId)for(const extension of ['txt','pdf'])await unlink(path.join('.local-data/mail',`${mailId}.${extension}`)).catch(()=>{});}
});
