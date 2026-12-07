import pg from 'pg';
import { dbConfig } from './local-db-config.mjs';
import { stagingDatabase } from './staging-config.mjs';
const staging = process.argv[2] === '--staging';
const email=(process.argv[staging ? 3 : 2]??'').trim().toLowerCase();
if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: npm run admin:add -- your-email@example.com');
if (staging && email !== process.env.MAIL_TEST_RECIPIENT?.trim().toLowerCase()) throw new Error('Use the configured staging inbox for administrator sign-in.');
const client=new pg.Client(staging ? stagingDatabase() : dbConfig);await client.connect();
try {await client.query('INSERT INTO administrators(email) VALUES($1) ON CONFLICT DO NOTHING',[email]);console.log('Administrator authorised. Request a sign-in link at /admin/sign-in.');} finally {await client.end();}
