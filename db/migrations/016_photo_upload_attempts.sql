ALTER TABLE photos
  ADD COLUMN upload_attempt_id uuid UNIQUE,
  ADD COLUMN upload_fingerprint text,
  ADD CONSTRAINT photo_upload_attempt_fingerprint_check
    CHECK ((upload_attempt_id IS NULL) = (upload_fingerprint IS NULL));
