import 'server-only';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { mailTestRecipients } from '../scripts/mail-test-recipients.mjs';
import { receiptFilename } from './receipt-pdf';

export type MailTransport = 'local' | 'resend';
export type MailMessage = {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  created_at: Date;
  transport: MailTransport;
  sender: string | null;
  receipt_order_id: string | null;
  receipt_pdf: Buffer | null;
};

export class MailDeliveryError extends Error {
  constructor(readonly code: string, readonly retry: boolean, readonly retryAfter = 0) {
    super(code);
  }
}

async function writePrivateFile(file: string, contents: string | Buffer) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, { mode: 0o600, flag: 'wx' });
    await rename(temp, file);
  } finally { await unlink(temp).catch(() => {}); }
}

export async function sendMail(message: MailMessage, fetcher = fetch): Promise<string | null> {
  const filename = message.receipt_order_id ? receiptFilename(message.receipt_order_id) : undefined;
  if (message.transport === 'local') {
    if (process.env.STAGING_MODE === '1') return null; // The private PostgreSQL outbox already retains the message.
    const folder = path.join(process.cwd(), '.local-data', 'mail');
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const attachment = filename && message.receipt_pdf ? `${message.id}.pdf` : undefined;
    if (attachment) await writePrivateFile(path.join(folder, attachment), message.receipt_pdf!);
    const headers = [
      'LOCAL TEST EMAIL - not sent over the internet', `Date: ${message.created_at.toUTCString()}`,
      `To: ${message.recipient}`, `Subject: ${message.subject}`,
    ];
    if (attachment) headers.push(`Attachment: ${attachment} (${filename})`);
    await writePrivateFile(path.join(folder, `${message.id}.txt`), headers.join('\n') + '\n\n' + message.body);
    return null;
  }

  const { RESEND_API_KEY, MAIL_TRANSPORT } = process.env;
  if (MAIL_TRANSPORT !== 'resend' || !RESEND_API_KEY?.startsWith('re_') || !message.sender) {
    throw new MailDeliveryError('provider_configuration', false);
  }
  if (!mailTestRecipients().includes(message.recipient)) {
    throw new MailDeliveryError('test_recipient_changed', false);
  }
  let response;
  try {
    response = await fetcher('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json',
        'Idempotency-Key': `timurs-mail/${message.id}`,
      },
      body: JSON.stringify({
        from: message.sender, to: [message.recipient], subject: message.subject, text: message.body,
        ...(filename && message.receipt_pdf ? { attachments: [{ filename, content: message.receipt_pdf.toString('base64') }] } : {}),
      }),
    });
  } catch { throw new MailDeliveryError('provider_unavailable', true); }

  const result = await response.json().catch(() => ({}));
  if (response.ok && typeof result?.id === 'string' && result.id.length > 0 && result.id.length <= 100) return result.id;
  if (response.status === 429) {
    const retryAfter = response.headers.get('Retry-After') ?? '';
    const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : (Date.parse(retryAfter) - Date.now()) / 1000;
    throw new MailDeliveryError('provider_rate_limit', true, Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 0);
  }
  if (response.ok || response.status === 408 || response.status >= 500 ||
      (response.status === 409 && result?.name === 'concurrent_idempotent_requests')) {
    throw new MailDeliveryError('provider_unavailable', true);
  }
  if (response.status === 401 || response.status === 403) throw new MailDeliveryError('provider_configuration', false);
  throw new MailDeliveryError('provider_rejected', false);
}
