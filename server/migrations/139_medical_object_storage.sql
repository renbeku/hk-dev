-- Only cipher-bearing documents are eligible to mirror. Legacy plaintext and
-- original diplomas remain on the unchanged legacy path until separately reviewed.
ALTER TABLE user_documents ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE review_docs ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX user_documents_storage_idx ON user_documents(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX review_docs_storage_idx ON review_docs(storage_object_id) WHERE storage_object_id IS NOT NULL;
