-- Expand-only links; existing photo bytes and encryption formats unchanged.
ALTER TABLE profile_media ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE user_avatars ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE clinic_photos ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX profile_media_storage_idx ON profile_media(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX user_avatars_storage_idx ON user_avatars(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX clinic_photos_storage_idx ON clinic_photos(storage_object_id) WHERE storage_object_id IS NOT NULL;
