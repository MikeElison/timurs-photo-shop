ALTER TABLE orders ADD COLUMN photo_collection text CHECK (length(photo_collection) BETWEEN 1 AND 80);
