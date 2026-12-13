ALTER TABLE administrators
  ADD COLUMN authenticator_secret text,
  ADD COLUMN authenticator_last_step bigint,
  ADD COLUMN authenticator_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN authenticator_retry_at timestamptz;

ALTER TABLE admin_sessions ADD COLUMN authenticator_verified boolean NOT NULL DEFAULT false;
