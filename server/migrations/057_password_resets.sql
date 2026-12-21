-- Восстановление пароля по почте: одноразовая ссылка на 30 минут. Хранится только хеш токена.
CREATE TABLE password_resets (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX password_resets_user ON password_resets(user_id, created_at);
