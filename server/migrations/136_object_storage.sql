-- Expand-only: existing writers/readers still use their original bytea columns.
-- No bytes are removed and no bucket is contacted by this migration.
CREATE TABLE storage_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class text NOT NULL CHECK (class IN ('feed','messenger','market','medical','profiles','system','organizations','reports')),
  source_type text NOT NULL CHECK (source_type ~ '^[a-z][a-z0-9_]{0,63}$'),
  source_id uuid NOT NULL,
  location_sha256 text NOT NULL CHECK (location_sha256 ~ '^[a-f0-9]{64}$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','verified')),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  CHECK ((state = 'verified') = (verified_at IS NOT NULL)),
  UNIQUE (class, source_type, source_id, location_sha256, sha256)
);
-- A deleted background leaves its object record for a separately approved
-- retention/cleanup worker. Do NOT delete external objects in SQL triggers.
ALTER TABLE background_images ADD COLUMN storage_object_id uuid REFERENCES storage_objects(id);
CREATE INDEX storage_objects_pending_idx ON storage_objects (class, created_at, id) WHERE state = 'pending';
CREATE INDEX background_images_storage_idx ON background_images (storage_object_id) WHERE storage_object_id IS NOT NULL;
