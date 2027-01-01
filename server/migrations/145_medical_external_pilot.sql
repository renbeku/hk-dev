-- Only explicitly encrypted data may be represented by an external-only object.
-- This migration never changes or deletes any existing bytes.
ALTER TABLE user_documents ALTER COLUMN data DROP NOT NULL;
ALTER TABLE user_documents ADD CHECK (data IS NOT NULL OR (enc IS NOT NULL AND storage_object_id IS NOT NULL));
ALTER TABLE review_docs ALTER COLUMN data DROP NOT NULL;
ALTER TABLE review_docs ADD CHECK (data IS NOT NULL OR (enc=1 AND enc IS NOT NULL AND storage_object_id IS NOT NULL));
