-- No existing bytea changed; new explicit external-only images have verified references.
ALTER TABLE product_photos ALTER COLUMN data DROP NOT NULL;
ALTER TABLE product_photos ADD CHECK (data IS NOT NULL OR storage_object_id IS NOT NULL);
ALTER TABLE profile_media ALTER COLUMN data DROP NOT NULL;
ALTER TABLE profile_media ADD CHECK (data IS NOT NULL OR storage_object_id IS NOT NULL);
