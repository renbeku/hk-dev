-- Фото админов и владельца для панели. Хранится сжатое изображение (до 2 МБ), без публичного доступа.
CREATE TABLE admin_avatars (
  user_id    uuid PRIMARY KEY REFERENCES users(id),
  mime       text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  data       bytea NOT NULL CHECK (octet_length(data) <= 2097152),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Роль «Финансовый админ»: только финансы и статистика, без аккаунтов, записей и модерации.
UPDATE admin_roles SET permissions = '{stats}', description = 'Финансы и статистика, без правки тарифов' WHERE name = 'Финансовый админ';
UPDATE admin_profiles ap SET permissions = '{stats}', updated_at = now() FROM admin_roles r WHERE ap.role_id = r.id AND r.name = 'Финансовый админ';
