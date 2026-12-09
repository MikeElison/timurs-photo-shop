ALTER TABLE orders ADD COLUMN payment_candidate_session_id text;

CREATE INDEX orders_payment_candidates_without_schedule ON orders(id)
  WHERE status IN ('pending', 'checkout_failed')
    AND payment_check_after IS NULL AND payment_candidate_session_id IS NOT NULL;
