-- Регистрация врачей и медцентров в приложении с проверкой (модерацией) и капча при любой регистрации.
-- Врач или медцентр после регистрации получает статус 'pending': войти нельзя, пока модератор не одобрит.
-- Одобрил → 'active'. Отклонил → 'rejected' с причиной (её видно при попытке входа).
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('invited','active','suspended','revoked','deleted','pending','rejected'));

-- Анкета заявки. Контакты здесь открыты модератору: без них не проверить врача или медцентр
-- (основные телефон и email в users зашифрованы ключом, которого на сервере нет).
CREATE TABLE registration_requests (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('doctor','clinic')),
  data        jsonb NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  note        text,
  decided_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX registration_requests_pending ON registration_requests(created_at) WHERE status = 'pending';

-- Капча: картинка с символами. В базе только хеш ответа; каждая капча — одна попытка и 10 минут.
CREATE TABLE captchas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  answer_hash text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX captchas_expires ON captchas(expires_at);
