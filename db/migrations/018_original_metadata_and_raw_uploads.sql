ALTER TABLE photos
  DROP CONSTRAINT photos_original_format_check,
  ADD CONSTRAINT photos_original_format_check
    CHECK (original_format IN ('jpeg', 'png', 'arw', 'cr2', 'cr3', 'dng', 'nef', 'nrw', 'orf', 'pef', 'raf', 'rw2', 'srw', 'iiq')),
  ADD COLUMN capture_details jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN hidden_original_specs text[] NOT NULL DEFAULT '{}';

CREATE TABLE raw_photo_uploads (
  id uuid PRIMARY KEY,
  admin_email text NOT NULL REFERENCES administrators(email) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  bucket text NOT NULL,
  extension text NOT NULL,
  original_name text NOT NULL,
  byte_count integer NOT NULL CHECK (byte_count BETWEEN 1 AND 262144000),
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON raw_photo_uploads(expires_at);
