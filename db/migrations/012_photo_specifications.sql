ALTER TABLE photos
  ADD COLUMN original_format text CHECK (original_format IN ('jpeg', 'png')),
  ADD COLUMN original_bytes integer CHECK (original_bytes > 0),
  ADD COLUMN original_colour_profile text;
