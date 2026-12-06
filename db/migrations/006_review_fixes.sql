ALTER TABLE photos ADD COLUMN revision integer NOT NULL DEFAULT 1;

ALTER TABLE orders ADD COLUMN checkout_attempt_id uuid UNIQUE;
ALTER TABLE orders ADD COLUMN checkout_verified_email boolean NOT NULL DEFAULT false;
