import 'server-only';
import { db } from './db';
import { stripeSandboxKeyConfigured } from './stripe';

const staleAfterSeconds = { email: 90, payments: 180 };
const overdueAfterSeconds = { email: 180, payments: 300 };
export type WorkerTask = keyof typeof staleAfterSeconds;
export type WorkerOutcome = 'ok' | 'failed' | 'paused';
type WorkerState = WorkerOutcome | 'waiting' | 'stale' | 'unavailable';
type WorkerCheck = {
  task: WorkerTask;
  outcome: WorkerOutcome | null;
  checked_at: Date | null;
  last_success_at: Date | null;
  age_seconds: number | null;
  oldest_due_at: Date | null;
  overdue_seconds: number | null;
};

export async function recordWorkerCheck(task: WorkerTask, outcome: WorkerOutcome) {
  await db.query(`INSERT INTO worker_health(task,outcome,checked_at,last_success_at)
    VALUES($1,$2,now(),CASE WHEN $2='ok' THEN now() END)
    ON CONFLICT (task) DO UPDATE SET outcome=excluded.outcome, checked_at=excluded.checked_at,
      last_success_at=coalesce(excluded.last_success_at,worker_health.last_success_at)
    WHERE worker_health.checked_at<=excluded.checked_at`, [task, outcome]);
}

export async function readWorkerHealth() {
  // Both services use the database clock. A missing migration can be reported during a rolling deploy.
  const result = await db.query<WorkerCheck>(`WITH backlog(task, oldest_due_at) AS (VALUES
      ('email', (SELECT min(next_attempt_at) FROM email_outbox
        WHERE receipt_order_id IS NOT NULL AND delivered_at IS NULL AND failed_at IS NULL
          AND next_attempt_at<=now() AND (lease_until IS NULL OR lease_until<=now())
          AND (send_until IS NULL OR send_until>now()))),
      ('payments', (SELECT min(coalesce(payment_check_after,created_at)) FROM orders
        WHERE status IN ('pending','checkout_failed') AND archived_at IS NULL
          AND (payment_check_after<=now() OR (payment_check_after IS NULL AND payment_candidate_session_id IS NOT NULL))))
    ) SELECT backlog.task, outcome, checked_at, last_success_at, oldest_due_at,
      extract(epoch FROM now()-checked_at)::float8 AS age_seconds,
      extract(epoch FROM now()-oldest_due_at)::float8 AS overdue_seconds
    FROM backlog LEFT JOIN worker_health USING(task)`).catch(() => undefined);
  const showPaymentWarning = stripeSandboxKeyConfigured();
  return (['email', 'payments'] as const).map(task => {
    const expected = task === 'email' || showPaymentWarning;
    const check = result?.rows.find(item => item.task === task);
    const state: WorkerState = !result ? 'unavailable' : !check?.outcome ? (expected ? 'waiting' : 'paused')
      : (check.age_seconds ?? 0) > staleAfterSeconds[task] ? 'stale' : check.outcome;
    const overdue = expected && (check?.overdue_seconds ?? 0) > overdueAfterSeconds[task];
    return {
      task, state, needsAttention: expected && (state !== 'ok' || overdue),
      checkedAt: check?.checked_at, lastSuccessAt: check?.last_success_at,
      oldestOverdueAt: overdue ? check?.oldest_due_at : undefined,
    };
  });
}
