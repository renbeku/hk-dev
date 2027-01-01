-- Chunk digests enable bounded, verified S3 range reads. Older records without
-- manifest remain on the compatible legacy stream path.
ALTER TABLE storage_objects ADD COLUMN chunk_hashes text[];
ALTER TABLE chat_media ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE clinic_chat_files ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX chat_media_storage_idx ON chat_media(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX clinic_chat_files_storage_idx ON clinic_chat_files(storage_object_id) WHERE storage_object_id IS NOT NULL;
