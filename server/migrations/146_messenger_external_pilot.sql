-- Explicit external-only ciphertext pilot. Existing ciphertext and metadata unchanged.
ALTER TABLE chat_media ALTER COLUMN data DROP NOT NULL;
ALTER TABLE chat_media ADD CHECK (data IS NOT NULL OR (enc IS TRUE AND storage_object_id IS NOT NULL));
ALTER TABLE clinic_chat_files ALTER COLUMN data DROP NOT NULL;
ALTER TABLE clinic_chat_files ADD CHECK (data IS NOT NULL OR storage_object_id IS NOT NULL);
