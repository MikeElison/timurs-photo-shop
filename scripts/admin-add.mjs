import pg from 'pg';
import { dbConfig } from './local-db-config.mjs';
import { stagingDatabase } from './staging-config.mjs';
import { mailTestRecipients } from './mail-test-recipients.mjs';
const staging = process.argv[2] === '--staging';
const email=(process.argv[staging ? 3 : 2]??'').trim().toLowerCase();
if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: npm run admin:add -- your-email@example.com');
if (staging && !mailTestRecipients().includes(email)) throw new Error('Add this administrator’s address to the approved staging inboxes first.');
const client=new pg.Client(staging ? stagingDatabase() : dbConfig);await client.connect();
try {await client.query('INSERT INTO administrators(email) VALUES($1) ON CONFLICT DO NOTHING',[email]);console.log('Administrator authorised. Request a sign-in link at /admin/sign-in.');} finally {await client.end();}
