ALTER TABLE download_tokens ADD COLUMN started_at timestamptz;

CREATE TABLE worker_health (
  task text PRIMARY KEY CHECK (task IN ('email', 'payments')),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'failed', 'paused')),
  checked_at timestamptz NOT NULL,
  last_success_at timestamptz
);
