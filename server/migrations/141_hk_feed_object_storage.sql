-- Shared media can be mirrored only when its current references identify one class.
ALTER TABLE hk_media ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX hk_media_storage_idx ON hk_media(storage_object_id) WHERE storage_object_id IS NOT NULL;
