-- Фоновые изображения платформы. Хранятся в базе, чтобы переезд на другой сервер шёл вместе с резервной копией БД.
-- Старые изображения не удаляются: на них опирается откат настроек.
CREATE TABLE background_images (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mime       text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  data       bytea NOT NULL CHECK (octet_length(data) BETWEEN 100 AND 3145728),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
