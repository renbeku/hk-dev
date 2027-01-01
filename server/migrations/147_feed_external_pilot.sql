-- Shared HK media may use a verified external reference for feed-only publication.
-- Existing rows, private/mixed material and draft uploads remain unchanged.
ALTER TABLE hk_media ALTER COLUMN data DROP NOT NULL;
ALTER TABLE hk_media ADD CHECK (data IS NOT NULL OR storage_object_id IS NOT NULL);
ALTER TABLE hk_media ADD COLUMN aspect_ratio double precision CHECK (aspect_ratio>0);
