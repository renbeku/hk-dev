-- Фото сотрудника медцентра: видно только внутри кабинета и в панели HealKap, поэтому без проверки модератором.
CREATE TABLE clinic_photos (
  member_id   uuid PRIMARY KEY REFERENCES clinic_members(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data_enc    bytea NOT NULL,                          -- зашифровано ключом HK_FILE_KEY
  updated_at  timestamptz NOT NULL DEFAULT now()
);
