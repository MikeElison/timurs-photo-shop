CREATE TABLE customer_accounts (
  email text PRIMARY KEY,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE customer_email_tokens (
  token_hash text PRIMARY KEY, email text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('register','login','recover')),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
CREATE TABLE customer_sessions (
  token_hash text PRIMARY KEY, email text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('account','guest')),
  expires_at timestamptz NOT NULL
);
-- Separate from redeemable tokens: consuming a token must not reset throttling.
CREATE TABLE customer_access_requests (
  email_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON customer_access_requests(email_hash,created_at);
CREATE INDEX ON customer_email_tokens(expires_at);
CREATE INDEX ON customer_sessions(expires_at);
