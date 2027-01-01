ALTER TABLE profile_change_requests ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE admin_avatars ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
ALTER TABLE staff_changes ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
-- Add a stable independent identity without changing the existing file_id/idx AAD.
ALTER TABLE owner_note_chunks ADD COLUMN object_source_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE owner_note_chunks ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX profile_change_storage_idx ON profile_change_requests(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX admin_avatar_storage_idx ON admin_avatars(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX staff_change_storage_idx ON staff_changes(storage_object_id) WHERE storage_object_id IS NOT NULL;
CREATE INDEX owner_note_chunk_storage_idx ON owner_note_chunks(storage_object_id) WHERE storage_object_id IS NOT NULL;
