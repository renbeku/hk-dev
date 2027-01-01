-- Expand only: existing bytes remain unchanged. New external-only backgrounds
-- are possible only via an explicitly enabled pilot, never by this migration.
ALTER TABLE background_images ALTER COLUMN data DROP NOT NULL;
ALTER TABLE background_images ADD CHECK (data IS NOT NULL OR storage_object_id IS NOT NULL);
