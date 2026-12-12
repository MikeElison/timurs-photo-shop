import { testOrigin } from './test-environment.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { db } from '../../lib/db';
import { deliverOutbox } from '../../lib/outbox';
import { MailDeliveryError, sendMail, type MailMessage } from '../../lib/mail-transport';
import { queueMail } from '../../lib/queue-mail';
import { MAIL_PAGE_SIZE } from '../../lib/pagination';
import { hashToken, newToken } from '../../lib/security';
import { outboxPreviewBody } from '../../lib/mail-status';

const base = testOrigin;
after(() => db.end());

test('staging outbox previews an outbox-only test buyer and keeps older real mail bodies private', async () => {
  const readPreviews = async (staging: boolean) => (await db.query(`SELECT id,${outboxPreviewBody(staging)} AS preview
    FROM (VALUES
      (1,'buyer@example.com','local','purchase:old','Earlier purchase for a real inbox'),
      (2,'buyer@example.com','resend','purchase:new','Delivered purchase for a real inbox'),
      (3,'buyer@example.invalid','local','purchase:fixture','Disposable buyer link'),
      (4,'admin@example.invalid','local','login:fixture','Administrator sign-in link')
    ) AS mail(id,recipient,transport,dedupe_key,body) ORDER BY id`)).rows.map(row => row.preview);
  assert.deepEqual(await readPreviews(true), [null, null, 'Disposable buyer link', null]);
  assert.deepEqual(await readPreviews(false), ['Earlier purchase for a real inbox', null, 'Disposable buyer link', 'Administrator sign-in link']);
});

test('dismissal clears only the selected warning and retains the failed message', async () => {
  const expired = randomUUID();
  const purchase = randomUUID();
  const sent = randomUUID();
  const email = `dismiss-${expired}@example.invalid`;
  const token = newToken();
  const headers = { Cookie: `timurs_admin=${token}`, Origin: base };
  const subject = `Expired sign-in ${expired}`;
  const dismiss = (requestHeaders: Record<string, string>) => fetch(base + '/admin/mail/dismiss', {
    method: 'POST', headers: requestHeaders, body: new URLSearchParams({ messageId: expired }), redirect: 'manual',
  });
  const viewOutbox = async (query = '') => {
    const response = await fetch(base + '/admin/mail' + query, { headers });
    assert.equal(response.status, 200);
    return response.text();
  };
  const attention = async () => {
    const response = await fetch(base + '/admin/mail/status', { headers });
    assert.equal(response.status, 200);
    return (await response.json()).attention;
  };
  const messageCard = (html: string, heading: string) => {
    const card = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/g)?.find(article => article.includes(heading));
    assert.ok(card);
    return card;
  };

  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '15 minutes')", [hashToken(token), email]);
    const before = await attention();
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,send_until,failed_at,failure_code)
      VALUES ($1,$3,$5,$6,'Original sign-in message',now()-interval '1 minute',now(),'link_expired'),
             ($2,$4,$5,'Failed purchase warning fixture','Original purchase message',now()+interval '1 day',now(),'retries_exhausted')`,
    [expired, purchase, `login:${expired}`, `purchase:${purchase}`, email, subject]);
    await db.query("UPDATE email_outbox SET created_at=now()-interval '1 day' WHERE id=$1", [expired]);
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,delivered_at,transport)
      VALUES ($1,$2,$3,'Recently delivered fixture','Private provider fixture body',now(),'resend')`, [sent, sent, email]);
    assert.equal(await attention(), before + 2);
    const active = messageCard(await viewOutbox(), subject);
    assert.match(active, /class="catalogue-message mail-attention"/);
    assert.match(active, /Dismiss warning/);

    assert.equal((await dismiss({ Origin: base })).status, 307);
    assert.equal((await dismiss({ ...headers, Origin: 'https://example.invalid' })).status, 404);
    assert.equal(await attention(), before + 2);
    const response = await dismiss(headers);
    assert.equal(response.status, 303);
    assert.ok(response.headers.get('location')?.endsWith('notice=dismissed'));
    assert.equal(await attention(), before + 1);
    const outbox = await viewOutbox();
    const dismissed = messageCard(outbox, subject);
    assert.doesNotMatch(dismissed, /mail-attention|Dismiss warning|Retry this email/);
    assert.match(dismissed, /Warning dismissed/);
    assert.match(dismissed, /The link has expired/);
    assert.match(dismissed, /Original sign-in message/);
    assert.match(messageCard(outbox, 'Failed purchase warning fixture'), /class="catalogue-message mail-attention"/);
    assert.ok(outbox.indexOf('Failed purchase warning fixture') < outbox.indexOf(subject));
    assert.ok(outbox.indexOf(subject) < outbox.indexOf('Recently delivered fixture'));
    const delivered = messageCard(outbox, 'Recently delivered fixture');
    assert.match(delivered, /Accepted by email provider/);
    assert.doesNotMatch(delivered, /Private provider fixture body/);
    const refreshForm = outbox.match(/<form[^>]*\bmail-refresh\b[\s\S]*?<\/form>/)?.[0];
    assert.ok(refreshForm);
    assert.match(refreshForm, /action="\/admin\/mail" method="get"/);
    assert.match(refreshForm, /<button[^>]*>Refresh delivery status<\/button>/);
    assert.ok((await dismiss(headers)).headers.get('location')?.endsWith('notice=no-warning'));
    assert.equal(await attention(), before + 1);
  } finally {
    await db.query('DELETE FROM email_outbox WHERE id=ANY($1)', [[expired, purchase, sent]]);
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
  }
});

test('outbox searches recipient emails, numbers filtered pages and preserves them after actions', async () => {
  const adminEmail = `mail-paging-${randomUUID()}@example.invalid`;
  const token = newToken();
  const headers = { Cookie: `timurs_admin=${token}`, Origin: base };
  const query = '%TAG';
  const recipient = `buyer%tag-${randomUUID()}@example.invalid`;
  const otherRecipient = recipient.replace('%', '-');
  const ids = Array.from({ length: MAIL_PAGE_SIZE + 1 }, () => randomUUID());
  const otherId = randomUUID();
  const outboxUrl = new URL('/admin/mail', base);
  const lastId = ids.at(-1)!;
  const action = (name: string) => fetch(`${outboxUrl.origin}/admin/mail/${name}`, {
    method: 'POST', headers, redirect: 'manual', body: new URLSearchParams({ messageId: lastId, q: query, page: '2' }),
  });

  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [adminEmail]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '15 minutes')", [hashToken(token), adminEmail]);
    const { rows: [{ count: previousTotal }] } = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM email_outbox');
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,created_at,failed_at,failure_code)
      SELECT id,id::text,$2,'Matching email ' || position,'Synthetic message',now()-position*interval '1 second',now(),'retries_exhausted'
      FROM unnest($1::uuid[]) WITH ORDINALITY AS items(id,position)
      UNION ALL SELECT $3,$3::uuid::text,$4,'Unrelated failed message','Synthetic message',now(),now(),'retries_exhausted'`,
    [ids, recipient, otherId, otherRecipient]);

    const allEmails = await (await fetch(outboxUrl, { headers })).text();
    assert.ok(allEmails.includes(`>${previousTotal + ids.length + 1} emails</p>`));

    outboxUrl.searchParams.set('q', ` ${query} `);
    const first = await (await fetch(outboxUrl, { headers })).text();
    assert.match(first, /Page 1 of 2/);
    assert.equal((first.match(/<article\b/g) ?? []).length, MAIL_PAGE_SIZE);
    assert.doesNotMatch(first, /Unrelated failed message/);
    assert.match(first, /View all email problems/);
    assert.match(first, /href="\/admin\/mail\?q=%25TAG&amp;page=2"/);

    outboxUrl.searchParams.set('page', '2');
    const last = await (await fetch(outboxUrl, { headers })).text();
    assert.match(last, /Page 2 of 2/);
    assert.ok(last.includes(`>${ids.length} matching emails</p>`));
    assert.match(last, new RegExp(`Matching email ${MAIL_PAGE_SIZE + 1}`));
    assert.equal((last.match(/<article\b/g) ?? []).length, 1);
    const refresh = last.match(/<form[^>]*\bmail-refresh\b[\s\S]*?<\/form>/)?.[0];
    assert.match(refresh ?? '', /name="q" value="%TAG"/);
    assert.match(refresh ?? '', /name="page" value="2"/);

    for (const [name, notice] of [['dismiss', 'dismissed'], ['retry', 'queued']]) {
      const response = await action(name);
      assert.equal(response.status, 303);
      const returned = new URL(response.headers.get('location')!);
      assert.equal(returned.pathname, '/admin/mail');
      assert.equal(returned.searchParams.get('q'), query);
      assert.equal(returned.searchParams.get('page'), '2');
      assert.equal(returned.searchParams.get('notice'), notice);
    }

    outboxUrl.search = new URLSearchParams({ q: 'no-matching-recipient' }).toString();
    const empty = await (await fetch(outboxUrl, { headers })).text();
    assert.match(empty, />0 matching emails<\/p>/);
    assert.doesNotMatch(empty, /class="pagination numbered-pagination"/);
  } finally {
    await db.query('DELETE FROM email_outbox WHERE id=ANY($1)', [[...ids, otherId]]);
    await db.query('DELETE FROM administrators WHERE email=$1', [adminEmail]);
  }
});

test('outage defers delivery, exhausts retries, alerts only administrators, and can be retried once', async () => {
  const id = randomUUID();
  const email = `mail-check-${id}@example.invalid`;
  const token = newToken();
  const headers = { Cookie: `timurs_admin=${token}`, Origin: base };
  const expectedDelays = [15, 45, 120, 240];
  const stats = async () => {
    const result = await db.query(`SELECT *, extract(epoch FROM next_attempt_at-now()) AS delay
      FROM email_outbox WHERE id=$1`, [id]);
    return result.rows[0];
  };
  const attention = async () => {
    const response = await fetch(base + '/admin/mail/status', { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return (await response.json()).attention;
  };
  const retry = (requestHeaders: Record<string, string>) => fetch(base + '/admin/mail/retry', {
    method: 'POST', headers: requestHeaders, body: new URLSearchParams({ messageId: id }), redirect: 'manual',
  });
  const fail = async () => { throw new MailDeliveryError('provider_unavailable', true); };

  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [email]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '15 minutes')", [hashToken(token), email]);
    const before = await attention();
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,send_until)
      VALUES($1,$2,$3,'Disposable email outage test','Test only',now()+interval '30 minutes')`, [id, id, email]);

    for (const [index, seconds] of expectedDelays.entries()) {
      assert.equal(await deliverOutbox({ messageId: id, send: fail }), 1);
      const row = await stats();
      assert.equal(row.attempts, index + 1);
      assert.equal(row.failed_at, null);
      assert.equal(row.failure_code, 'provider_unavailable');
      assert.ok(Number(row.delay) > seconds - 5 && Number(row.delay) <= seconds);
      assert.equal(await deliverOutbox({ messageId: id, send: fail }), 0);
      await db.query("UPDATE email_outbox SET next_attempt_at=now()-interval '1 second' WHERE id=$1", [id]);
    }
    assert.equal(await attention(), before);
    assert.equal(await deliverOutbox({ messageId: id, send: fail }), 1);
    const exhausted = await stats();
    assert.equal(exhausted.attempts, 5);
    assert.equal(exhausted.failure_code, 'retries_exhausted');
    assert.ok(exhausted.failed_at);
    assert.equal(await attention(), before + 1);
    assert.equal((await fetch(base + '/admin/mail/status', { redirect: 'manual' })).status, 307);
    assert.equal((await retry({ Origin: base })).status, 307);
    assert.equal((await retry({ ...headers, Origin: 'https://example.invalid' })).status, 404);

    const outbox = await (await fetch(base + '/admin/mail', { headers })).text();
    assert.match(outbox, /class="[^"]*mail-attention/);
    assert.match(outbox, /Automatic retries ran out/);
    assert.match(outbox, /Retry this email/);
    const dismissed = await fetch(base + '/admin/mail/dismiss', {
      method: 'POST', headers, body: new URLSearchParams({ messageId: id }), redirect: 'manual',
    });
    assert.ok(dismissed.headers.get('location')?.endsWith('notice=dismissed'));
    assert.ok((await stats()).warning_dismissed_at);
    const requeued = await retry(headers);
    assert.equal(requeued.status, 303);
    assert.ok(requeued.headers.get('location')?.endsWith('notice=queued'));
    assert.equal((await stats()).attempts, 0);
    assert.equal((await stats()).warning_dismissed_at, null);
    assert.equal((await stats()).first_attempt_at.getTime(), exhausted.first_attempt_at.getTime());
    assert.equal(await attention(), before);

    let sends = 0;
    const send = async () => { sends++; return 'test-provider-message'; };
    await Promise.all([deliverOutbox({ messageId: id, send }), deliverOutbox({ messageId: id, send })]);
    assert.equal(sends, 1);
    assert.ok((await stats()).delivered_at);
    assert.ok((await retry(headers)).headers.get('location')?.endsWith('notice=unavailable'));
  } finally {
    await db.query('DELETE FROM email_outbox WHERE id=$1', [id]);
    await db.query('DELETE FROM administrators WHERE email=$1', [email]);
  }
});

test('expired links are skipped and permanent refusals stop automatic delivery', async () => {
  const expired = randomUUID();
  const rejected = randomUUID();
  try {
    await db.query(`INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body,send_until)
      VALUES($1,$3,'mail@example.invalid','Test','Test',now()-interval '1 second'),
            ($2,$4,'mail@example.invalid','Test','Test',now()+interval '10 minutes')`,
    [expired, rejected, expired, rejected]);
    const send = async () => { throw new MailDeliveryError('provider_rejected', false); };
    assert.equal(await deliverOutbox({ messageId: expired, send }), 0);
    assert.equal(await deliverOutbox({ messageId: rejected, send }), 1);
    assert.equal(await deliverOutbox({ messageId: rejected, send }), 0);
    const rows = await db.query('SELECT id,attempts,failed_at,failure_code FROM email_outbox WHERE id=ANY($1)', [[expired, rejected]]);
    assert.equal(rows.rows.find(row => row.id === expired)?.attempts, 0);
    assert.equal(rows.rows.find(row => row.id === expired)?.failure_code, 'link_expired');
    assert.equal(rows.rows.find(row => row.id === rejected)?.attempts, 1);
    assert.equal(rows.rows.find(row => row.id === rejected)?.failure_code, 'provider_rejected');
    assert.ok(rows.rows.every(row => row.failed_at));
  } finally {
    await db.query('DELETE FROM email_outbox WHERE id=ANY($1)', [[expired, rejected]]);
  }
});

test('Resend uses both approved inboxes and preserves PDF bytes and idempotency across attempts', async () => {
  const recipient = 'inbox@example.invalid';
  const second = 'second@example.invalid';
  const env = { MAIL_TRANSPORT: 'resend', MAIL_TEST_RECIPIENTS: `${recipient}, SECOND@EXAMPLE.INVALID`,
    RESEND_API_KEY: 're_fixture', MAIL_FROM: 'Timurs Photography <shop@mail.example.invalid>' };
  const previous = { ...process.env };
  Object.assign(process.env, env);
  const id = randomUUID();
  const pdf = Buffer.from('%PDF-test-only');
  const message: MailMessage = {
    id, recipient, subject: 'Test', body: 'Test receipt', created_at: new Date(), transport: 'resend',
    sender: env.MAIL_FROM, receipt_order_id: randomUUID(), receipt_pdf: pdf,
  };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await queueMail(client, { dedupeKey: id, recipient, subject: 'Test', body: 'Test', validForSeconds: 600 });
    await queueMail(client, { dedupeKey: `${id}-second`, recipient: second, subject: 'Test', body: 'Test', validForSeconds: 600 });
    await queueMail(client, { dedupeKey: `${id}-local`, recipient: 'other@example.invalid', subject: 'Test', body: 'Test', validForSeconds: 600 });
    const result = await client.query('SELECT transport,sender FROM email_outbox WHERE dedupe_key=ANY($1) ORDER BY dedupe_key',
      [[id, `${id}-local`, `${id}-second`]]);
    assert.deepEqual(result.rows, [{ transport: 'resend', sender: env.MAIL_FROM }, { transport: 'local', sender: null },
      { transport: 'resend', sender: env.MAIL_FROM }]);

    const calls: string[] = [];
    const sendRequest: typeof fetch = async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(new Headers(options?.headers).get('idempotency-key'), `timurs-mail/${id}`);
      const body = String(options?.body);
      calls.push(body);
      const payload = JSON.parse(body);
      assert.deepEqual(payload.to, [recipient]);
      assert.equal(payload.attachments[0].filename, `timurs-receipt-${message.receipt_order_id}.pdf`);
      assert.deepEqual(Buffer.from(payload.attachments[0].content, 'base64'), pdf);
      return calls.length === 1
        ? new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
        : Response.json({ id: 'provider-accepted' });
    };
    await assert.rejects(sendMail(message, sendRequest), { code: 'provider_rate_limit', retry: true, retryAfter: 60 });
    assert.equal(await sendMail(message, sendRequest), 'provider-accepted');
    assert.equal(calls[0], calls[1]);
    assert.equal(await sendMail({ ...message, id: randomUUID(), recipient: second }, async (_url, options) => {
      assert.deepEqual(JSON.parse(String(options?.body)).to, [second]);
      return Response.json({ id: 'second-provider-accepted' });
    }), 'second-provider-accepted');
    await assert.rejects(sendMail({ ...message, recipient: 'other@example.invalid' }, sendRequest), {
      code: 'test_recipient_changed', retry: false,
    });
    assert.equal(calls.length, 2);
    process.env.MAIL_TEST_RECIPIENTS = second;
    await assert.rejects(sendMail(message, sendRequest), { code: 'test_recipient_changed', retry: false });
    assert.equal(calls.length, 2);
  } finally {
    await client.query('ROLLBACK').finally(() => client.release());
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
