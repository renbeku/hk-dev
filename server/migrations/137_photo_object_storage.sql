-- Expand-only. Existing clients and older binaries continue to read bytea.
ALTER TABLE product_photos ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE user_post_photos ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX product_photos_storage_idx ON product_photos(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX user_post_photos_storage_idx ON user_post_photos(storage_object_id) WHERE storage_object_id IS NOT NULL;
