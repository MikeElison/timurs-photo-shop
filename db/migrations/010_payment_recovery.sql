ALTER TABLE orders
  DROP CONSTRAINT orders_status_check,
  ADD CONSTRAINT orders_status_check CHECK (status IN ('pending', 'paid', 'checkout_failed', 'expired')),
  ADD COLUMN payment_check_after timestamptz DEFAULT (now() + interval '2 minutes'),
  ADD COLUMN payment_check_token uuid,
  ADD COLUMN payment_checked_at timestamptz,
  ADD COLUMN payment_issue text CHECK (payment_issue IN (
    'missing_session', 'stripe_unavailable', 'session_unavailable', 'session_mismatch', 'payment_unconfirmed', 'fulfilment_failed'
  ));

CREATE INDEX orders_payment_checks ON orders(payment_check_after, id)
  WHERE status IN ('pending', 'checkout_failed') AND payment_check_after IS NOT NULL;
CREATE INDEX orders_payment_attention ON orders(created_at DESC, id)
  WHERE status IN ('pending', 'checkout_failed') AND payment_issue IS NOT NULL;
