import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { mailTestRecipients } from '../scripts/mail-test-recipients.mjs';

type NewMail = {
  dedupeKey: string;
  recipient: string;
  subject: string;
  body: string;
  validForSeconds: number;
  receiptOrderId?: string;
};

export async function queueMail(client: PoolClient, message: NewMail) {
  // Internet delivery in the prototype is restricted to approved test inboxes.
  // The routing decision is stored on each message so switching configuration
  // cannot send old local mail or change an in-flight Resend request body.
  const useResend = process.env.MAIL_TRANSPORT === 'resend' && mailTestRecipients().includes(message.recipient);
  await client.query(`INSERT INTO email_outbox
    (id,dedupe_key,recipient,subject,body,send_until,receipt_order_id,transport,sender)
    VALUES($1,$2,$3,$4,$5,now()+$6*interval '1 second',$7,$8,$9)
    ON CONFLICT (dedupe_key) DO NOTHING`, [randomUUID(), message.dedupeKey, message.recipient, message.subject,
    message.body, message.validForSeconds, message.receiptOrderId ?? null, useResend ? 'resend' : 'local',
    useResend ? process.env.MAIL_FROM?.trim() || 'Timurs Photography <onboarding@resend.dev>' : null]);
}
