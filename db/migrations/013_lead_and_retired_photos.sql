ALTER TABLE photos
  ADD COLUMN featured boolean NOT NULL DEFAULT false,
  ADD COLUMN retired_at timestamptz,
  ADD COLUMN files_removed_at timestamptz,
  ADD CONSTRAINT featured_photo_must_be_published CHECK (NOT featured OR published),
  ADD CONSTRAINT retired_photo_must_be_hidden CHECK (retired_at IS NULL OR NOT published);

CREATE UNIQUE INDEX photos_single_lead ON photos(featured) WHERE featured;
DROP INDEX photos_public_listing;
CREATE INDEX photos_public_listing ON photos(featured DESC, created_at DESC, id) WHERE published;
