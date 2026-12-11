-- Historical unbound orders have no reliable count of earlier Stripe requests.
ALTER TABLE orders ADD COLUMN checkout_create_attempts integer,
  ADD COLUMN checkout_rejected boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT checkout_rejected_before_session CHECK (NOT checkout_rejected OR (
    status='expired' AND stripe_session_id IS NULL AND paid_at IS NULL AND payment_checked_at IS NOT NULL
  ));

WITH history AS (
  SELECT o.id, (CASE WHEN row_number() OVER (PARTITION BY o.email ORDER BY o.paid_at,o.id)=1
    THEN 'first_' ELSE 'returning_' END) || (CASE WHEN EXISTS (
      SELECT 1 FROM customer_accounts a WHERE a.email=o.email AND a.verified_at<=o.paid_at
    ) THEN 'registered' ELSE 'guest' END) AS label
  FROM orders o WHERE o.status='paid' AND o.paid_at IS NOT NULL
)
UPDATE orders o SET buyer_label=h.label FROM history h
WHERE o.id=h.id AND o.buyer_label IS DISTINCT FROM h.label;

-- Classify at confirmation, including when an older worker is still serving
-- during deployment. Fulfilment serializes the transition per buyer email.
CREATE FUNCTION classify_paid_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.buyer_label := (CASE WHEN EXISTS (
    SELECT 1 FROM orders prior WHERE prior.email=NEW.email AND prior.status='paid'
  ) THEN 'returning_' ELSE 'first_' END) || (CASE WHEN EXISTS (
    SELECT 1 FROM customer_accounts a WHERE a.email=NEW.email AND a.verified_at<=NEW.paid_at
  ) THEN 'registered' ELSE 'guest' END);
  RETURN NEW;
END;
$$;

CREATE TRIGGER order_buyer_label_at_payment BEFORE UPDATE OF status ON orders
FOR EACH ROW WHEN (OLD.status<>'paid' AND NEW.status='paid' AND NEW.paid_at IS NOT NULL)
EXECUTE FUNCTION classify_paid_order();
