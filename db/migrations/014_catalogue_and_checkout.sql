ALTER TABLE photos
  ADD COLUMN image_description text CHECK (length(image_description) BETWEEN 1 AND 300),
  ADD COLUMN responsive_preview boolean NOT NULL DEFAULT false;

ALTER TABLE orders
  ADD COLUMN checkout_options_version smallint NOT NULL DEFAULT 1,
  DROP CONSTRAINT orders_payment_issue_check,
  ADD CONSTRAINT orders_payment_issue_check CHECK (payment_issue IN (
    'missing_session', 'stripe_unavailable', 'session_unavailable', 'session_mismatch', 'payment_unconfirmed', 'fulfilment_failed', 'photo_retired'
  ));
