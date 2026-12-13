ALTER TABLE customer_access_requests
  ADD COLUMN scope text NOT NULL DEFAULT 'account' CHECK (scope IN ('account', 'recovery')),
  ADD COLUMN source_hash text;
