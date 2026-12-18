-- «Мои документы» пользователя приложения: снимки, фото и файлы, которые он сам загрузил.
-- Хранятся на сервере, чтобы были на всех устройствах и не пропадали после перезапуска приложения.
-- Видит и отправляет их только сам владелец (например, врачу в переписке).
CREATE TABLE user_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo','xray','file')),
  mime text NOT NULL,
  name text NOT NULL CHECK (length(name) <= 120),
  size int NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_documents_user ON user_documents(user_id, created_at DESC);
