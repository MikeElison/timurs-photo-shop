ALTER TABLE photos
  ADD COLUMN published_at timestamptz,
  ADD COLUMN last_edited_at timestamptz;

-- Start recording the first save of new uploads without dating existing photos.
ALTER TABLE photos ALTER COLUMN last_edited_at SET DEFAULT now();

ALTER TABLE orders ADD COLUMN archived_at timestamptz;
