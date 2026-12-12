import { testOrigin } from './test-environment.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { after, test } from 'node:test';
import { db } from '../../lib/db';
import { hashToken, newToken } from '../../lib/security';
import { readWorkerHealth, recordWorkerCheck } from '../../lib/worker-health';

after(() => db.end());

test('the worker records real queue progress and Admin flags missing, stale and failed checks', async () => {
  const admin = `worker-${randomUUID()}@example.invalid`;
  const token = newToken(), message = randomUUID();
  const headers = { Cookie: `timurs_admin=${token}` };
  const statusUrl = `${testOrigin}/admin/mail/status`;
  const adminStatus = async () => {
    const response = await fetch(statusUrl, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return response.json();
  };
  const outboxPage = async () => {
    const response = await fetch(`${testOrigin}/admin/mail`, { headers });
    assert.equal(response.status, 200);
    return response.text();
  };

  try {
    await db.query('INSERT INTO administrators(email) VALUES($1)', [admin]);
    await db.query("INSERT INTO admin_sessions VALUES($1,$2,now()+interval '10 minutes')", [hashToken(token), admin]);
    const anonymous = await fetch(statusUrl, { redirect: 'manual' });
    assert.equal(anonymous.status, 307);
    assert.match(anonymous.headers.get('location') ?? '', /\/admin\/sign-in$/);
    assert.equal((await adminStatus()).workerAttention, true);
    assert.match(await outboxPage(), /Waiting for first check/);

    await db.query('INSERT INTO email_outbox(id,dedupe_key,recipient,subject,body) VALUES($1,$2,$3,$4,$5)',
      [message, message, admin, 'Worker test fixture', 'Disposable test mail']);
    // Keep Stripe and external email unavailable in this process. It still runs the real watch command and local transport.
    const worker = spawn(process.execPath, ['--conditions=react-server', '--import', 'tsx', 'scripts/mail-flush.ts', '--watch'], {
      env: { ...process.env, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', MAIL_TRANSPORT: 'local' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    const exited = once(worker, 'exit');
    let diagnostics = '';
    worker.stderr.on('data', chunk => { diagnostics += chunk; });
    try {
      const deadline = Date.now() + 8000;
      while (true) {
        const { rows: [row] } = await db.query(`SELECT delivered_at IS NOT NULL AS delivered,
          (SELECT outcome FROM worker_health WHERE task='email') AS email,
          (SELECT outcome FROM worker_health WHERE task='payments') AS payments FROM email_outbox WHERE id=$1`, [message]);
        if (row.delivered && row.email === 'ok' && row.payments === 'paused') break;
        assert.ok(worker.exitCode === null && Date.now() < deadline, `Timed out waiting for the test worker. ${diagnostics}`);
        await wait(100);
      }
      const page = await outboxPage();
      assert.match(page, /Email delivery<\/dt><dd><strong>Active/);
      assert.match(page, /Payment recovery<\/dt><dd><strong>Paused/);
      assert.match(page, /Last check <time/);
    } finally {
      worker.kill('SIGTERM');
      await exited;
    }

    // The web service expects payment recovery. A working email loop alone does not clear the badge.
    assert.equal((await adminStatus()).workerAttention, true);
    await recordWorkerCheck('payments', 'ok');
    assert.equal((await adminStatus()).workerAttention, false);
    await db.query("UPDATE worker_health SET checked_at=now()-interval '4 minutes' WHERE task='email'");
    const lastSuccess = (await readWorkerHealth()).find(task => task.task === 'email')?.lastSuccessAt;
    assert.ok(lastSuccess);
    assert.equal((await adminStatus()).workerAttention, true);
    assert.match(await outboxPage(), /Email delivery<\/dt><dd><strong>No recent check/);
    await recordWorkerCheck('email', 'failed');
    assert.match(await outboxPage(), /Email delivery<\/dt><dd><strong>Check failed/);
    assert.deepEqual((await readWorkerHealth()).find(task => task.task === 'email')?.lastSuccessAt, lastSuccess);
    await recordWorkerCheck('email', 'ok');
    assert.equal((await adminStatus()).workerAttention, false);
  } finally {
    await db.query('DELETE FROM worker_health');
    await db.query('DELETE FROM email_outbox WHERE id=$1', [message]);
    await db.query('DELETE FROM administrators WHERE email=$1', [admin]);
  }
});
