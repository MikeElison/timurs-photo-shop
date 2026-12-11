ALTER TABLE photos ADD COLUMN deletion_requested_at timestamptz,
  ADD CONSTRAINT deletion_requires_retirement CHECK (deletion_requested_at IS NULL OR retired_at IS NOT NULL);
CREATE INDEX photos_pending_deletion ON photos(deletion_requested_at,id) WHERE deletion_requested_at IS NOT NULL;
CREATE TABLE deleted_photo_upload_attempts (attempt_id uuid PRIMARY KEY);

-- A verified expired checkout keeps its receipt-free order history and can
-- release the link to a removed photo. Paid and unresolved orders still need it.
ALTER TABLE orders ALTER COLUMN photo_id DROP NOT NULL,
  ADD CONSTRAINT orders_only_expired_can_lose_photo CHECK (photo_id IS NOT NULL OR status='expired'),
  ADD COLUMN buyer_label text CHECK (buyer_label IN (
    'first_guest', 'returning_guest', 'first_registered', 'returning_registered'
  ));
CREATE INDEX orders_photo_sales ON orders(photo_id,status) WHERE photo_id IS NOT NULL;

WITH history AS (
  SELECT o.id, row_number() OVER (PARTITION BY o.email ORDER BY o.paid_at,o.id) = 1 AS first_purchase,
    o.checkout_verified_email OR EXISTS (
      SELECT 1 FROM customer_accounts a WHERE a.email=o.email AND a.verified_at<=o.paid_at
    ) AS registered
  FROM orders o WHERE o.status='paid' AND o.paid_at IS NOT NULL
)
UPDATE orders o SET buyer_label =
  (CASE WHEN h.first_purchase THEN 'first_' ELSE 'returning_' END) ||
  (CASE WHEN h.registered THEN 'registered' ELSE 'guest' END)
FROM history h WHERE o.id=h.id;

-- Older delivered purchase messages may only have their order in the dedupe key.
UPDATE email_outbox mail SET receipt_order_id=o.id FROM orders o
WHERE mail.receipt_order_id IS NULL AND mail.dedupe_key='purchase:' || o.id::text AND o.status='paid';
