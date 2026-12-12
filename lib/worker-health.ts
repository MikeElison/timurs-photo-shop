import 'server-only';
import { db } from './db';
import { stripeSandboxKeyConfigured } from './stripe';

const staleAfterSeconds = { email: 90, payments: 180 };
export type WorkerTask = keyof typeof staleAfterSeconds;
export type WorkerOutcome = 'ok' | 'failed' | 'paused';
type WorkerState = WorkerOutcome | 'waiting' | 'stale' | 'unavailable';
type WorkerCheck = {
  task: WorkerTask;
  outcome: WorkerOutcome;
  checked_at: Date;
  last_success_at: Date | null;
  age_seconds: number;
};

export async function recordWorkerCheck(task: WorkerTask, outcome: WorkerOutcome) {
  await db.query(`INSERT INTO worker_health(task,outcome,checked_at,last_success_at)
    VALUES($1,$2,now(),CASE WHEN $2='ok' THEN now() END)
    ON CONFLICT (task) DO UPDATE SET outcome=excluded.outcome, checked_at=excluded.checked_at,
      last_success_at=coalesce(excluded.last_success_at,worker_health.last_success_at)`, [task, outcome]);
}

export async function readWorkerHealth() {
  // Both services use the database clock. A missing migration can be reported during a rolling deploy.
  const result = await db.query<WorkerCheck>(`SELECT task,outcome,checked_at,last_success_at,
    extract(epoch FROM now()-checked_at)::float8 AS age_seconds FROM worker_health`).catch(() => undefined);
  const showPaymentWarning = stripeSandboxKeyConfigured();
  return (['email', 'payments'] as const).map(task => {
    const expected = task === 'email' || showPaymentWarning;
    const check = result?.rows.find(item => item.task === task);
    const state: WorkerState = !result ? 'unavailable' : !check ? (expected ? 'waiting' : 'paused')
      : check.age_seconds > staleAfterSeconds[task] ? 'stale' : check.outcome;
    return {
      task, state, needsAttention: expected && state !== 'ok',
      checkedAt: check?.checked_at, lastSuccessAt: check?.last_success_at,
    };
  });
}
