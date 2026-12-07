ALTER TABLE email_outbox ADD COLUMN warning_dismissed_at timestamptz;

DROP INDEX email_outbox_attention;
CREATE INDEX email_outbox_attention ON email_outbox (failed_at)
  WHERE failed_at IS NOT NULL AND delivered_at IS NULL AND warning_dismissed_at IS NULL;
