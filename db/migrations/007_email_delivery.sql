ALTER TABLE email_outbox
  ADD COLUMN transport text NOT NULL DEFAULT 'local' CHECK (transport IN ('local', 'resend')),
  ADD COLUMN sender text,
  ADD COLUMN send_until timestamptz,
  ADD COLUMN receipt_order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  ADD COLUMN receipt_pdf bytea,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN first_attempt_at timestamptz,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN lease_id uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN failed_at timestamptz,
  ADD COLUMN failure_code text,
  ADD COLUMN provider_message_id text;

UPDATE email_outbox SET send_until = CASE
  WHEN dedupe_key LIKE 'login:%' THEN created_at + interval '10 minutes'
  WHEN dedupe_key LIKE 'customer:%' THEN created_at + interval '30 minutes'
  WHEN dedupe_key LIKE 'purchase:%' THEN created_at + interval '30 days'
END WHERE delivered_at IS NULL;

UPDATE email_outbox mail SET receipt_order_id = orders.id
FROM orders WHERE mail.delivered_at IS NULL AND mail.dedupe_key = 'purchase:' || orders.id::text;

CREATE INDEX email_outbox_due ON email_outbox (next_attempt_at, id)
  WHERE delivered_at IS NULL AND failed_at IS NULL;
CREATE INDEX email_outbox_attention ON email_outbox (failed_at)
  WHERE failed_at IS NOT NULL AND delivered_at IS NULL;
