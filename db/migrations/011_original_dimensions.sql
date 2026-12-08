ALTER TABLE photos ADD COLUMN original_width integer, ADD COLUMN original_height integer,
  ADD CONSTRAINT photos_original_dimensions_check CHECK (
    (original_width IS NULL AND original_height IS NULL) OR
    (original_width IS NOT NULL AND original_height IS NOT NULL AND original_width > 0 AND original_height > 0)
  );
