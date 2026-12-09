import { testOrigin } from './test-environment.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../../lib/db';
import { hashToken, newToken } from '../../lib/security';
const base=testOrigin;
after(async()=>{await db.end();});

test('navigation reflects verified customer state and customer/admin logout revoke only their own sessions',async()=>{
  const email=`navigation-${randomUUID()}@example.invalid`, customer=newToken(), admin=newToken();
  const cookie=`timurs_customer=${customer}; timurs_admin=${admin}`;
  const get=(route:string,session=cookie)=>fetch(base+route,{headers:{Cookie:session},redirect:'manual'});
  const logout=(route:string)=>fetch(base+route,{method:'POST',headers:{Cookie:cookie,Origin:base},redirect:'manual'});
  try{
    const publicPage=await (await get('/','')).text();assert.ok(publicPage.includes('>The collection ↗</a>'));assert.ok(publicPage.includes('>Sign in</a>'));assert.ok(publicPage.includes('>Admin</a>'));assert.ok(!publicPage.includes('>Manage photos</a>'));
    const adminSignIn=await (await get('/admin/sign-in','')).text();assert.match(adminSignIn, /<a href="\/">View shop<\/a>/);
    await db.query('INSERT INTO customer_accounts(email) VALUES($1)',[email]);
    await db.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,'account',now()+interval '1 hour')",[hashToken(customer),email]);
    await db.query('INSERT INTO administrators(email) VALUES($1)',[email]);
    await db.query("INSERT INTO admin_sessions(token_hash,email,expires_at) VALUES($1,$2,now()+interval '1 hour')",[hashToken(admin),email]);
    const account=await (await get('/account')).text();assert.ok(account.includes('>Sign out</button>'));assert.ok(!account.includes('>Sign in</a>'));assert.ok(!account.includes('Download links last five minutes'));
    for(const route of ['/admin','/admin/photos/new','/admin/orders','/admin/mail']){const response=await get(route);assert.equal(response.status,200);const html=await response.text();assert.ok(html.includes('aria-label="Administration"'));assert.ok(html.includes('>Your collection</a>'));assert.ok(html.includes('>Add a new photo</a>'));const visible=html.split('<header>')[1]?.split('</header>')[0];assert.ok(visible);assert.ok(!visible.includes('My purchases'));assert.ok(!visible.includes('>Sign in</a>'));assert.equal((visible.match(/<nav /g)||[]).length,1);assert.equal((html.split('<main')[1]?.split('</main>')[0].match(/aria-label="Administration"/g)||[]).length,0);if(route==='/admin')assert.ok(!html.includes('aria-label="Add a photo"'));if(route==='/admin/photos/new')assert.ok(html.includes('aria-label="Add a photo"'));assert.ok(html.includes('Sign out of administration'));}
    assert.equal((await logout('/account/logout')).status,303);assert.equal((await get('/account')).status,307);assert.equal((await get('/admin')).status,200);
    await db.query("INSERT INTO customer_sessions(token_hash,email,kind,expires_at) VALUES($1,$2,'account',now()+interval '1 hour')",[hashToken(customer),email]);
    assert.equal((await logout('/auth/logout')).status,303);assert.equal((await get('/admin')).status,307);assert.equal((await get('/account')).status,200);
    await db.query("UPDATE customer_sessions SET kind='guest' WHERE token_hash=$1",[hashToken(customer)]);
    assert.ok((await (await get('/account')).text()).includes('End guest access'));
  }finally{
    await db.query('DELETE FROM customer_sessions WHERE email=$1',[email]);await db.query('DELETE FROM customer_accounts WHERE email=$1',[email]);await db.query('DELETE FROM administrators WHERE email=$1',[email]);
  }
});
