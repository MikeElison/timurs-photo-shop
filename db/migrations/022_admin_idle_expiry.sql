ALTER TABLE admin_sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();
