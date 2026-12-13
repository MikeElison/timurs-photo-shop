import './test-environment.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { db } from '../../lib/db';
import { redactExpiredMailLinks } from '../../lib/outbox-retention';
import { newToken } from '../../lib/security';

after(() => db.end());

test('outbox redaction removes expired credentials and preserves receipts and pending messages', async () => {
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const receipt = Buffer.from('%PDF-fixture');
  const body = `Receipt reference\nhttps://shop.example.invalid/purchases/access?token=${newToken()}\nOpen https://shop.example.invalid/account/confirm#token=${newToken()}&purpose=recover\nHelp at https://shop.example.invalid/purchases/recover`;
  try {
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,send_until,delivered_at,receipt_pdf)
      VALUES($1,$1::uuid::text,'fixture@example.invalid','Expired',$4,now()-interval '1 hour',now(),$5),
        ($2,$2::uuid::text,'fixture@example.invalid','Still valid',$4,now()+interval '1 hour',now(),NULL),
        ($3,$3::uuid::text,'fixture@example.invalid','In queue',$4,now()-interval '1 hour',NULL,NULL)`, [...ids, body, receipt]);
    assert.equal(await redactExpiredMailLinks(), 1);
    const { rows } = await db.query<{ id: string; body: string; receipt_pdf: Buffer | null }>(
      'SELECT id,body,receipt_pdf FROM email_outbox WHERE id=ANY($1::uuid[])', [ids]);
    const expired = rows.find(row => row.id === ids[0]);
    assert.ok(expired);
    assert.equal(expired.body, 'Receipt reference\n[Expired private link removed]\nOpen [Expired private link removed]\nHelp at https://shop.example.invalid/purchases/recover');
    assert.deepEqual(expired.receipt_pdf, receipt);
    assert.ok(rows.filter(row => row.id !== ids[0]).every(row => row.body === body));
    assert.equal(await redactExpiredMailLinks(), 0);
  } finally { await db.query('DELETE FROM email_outbox WHERE id=ANY($1::uuid[])', [ids]); }
});
