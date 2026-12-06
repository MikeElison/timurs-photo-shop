ALTER TABLE photos ADD COLUMN storage jsonb NOT NULL DEFAULT '{"backend":"local"}'::jsonb;
ALTER TABLE photos ADD CONSTRAINT photos_storage_backend CHECK (storage->>'backend' IS NOT NULL AND storage->>'backend' IN ('local','s3'));
