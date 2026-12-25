-- Вход и регистрация по коду из письма. Строка есть и у запроса, по которому письмо не ушло (нет такого логина): ответ и лимиты одинаковы.
-- Почта и логин хранятся только отпечатком (HMAC), код тоже.
CREATE TABLE email_codes (
  token_hash  text PRIMARY KEY,                                     -- билет, который остался на устройстве
  target      text NOT NULL,                                        -- отпечаток введённого: почта с ролью или логин
  ip_hash     text NOT NULL,
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,          -- кому ушёл код, если аккаунт есть
  via         text NOT NULL DEFAULT 'email' CHECK (via IN ('email', 'login')),   -- что ввёл человек
  email_hash  text,                                                 -- почта, на которую ушёл код: сменилась, значит код уже не впускает
  role        text CHECK (role IN ('patient', 'doctor')),
  code_hash   text,                                                 -- пусто: письма не было, верного кода нет
  attempts    int NOT NULL DEFAULT 0,
  used_at     timestamptz,
  signup_hash text UNIQUE,                                          -- почта подтверждена, аккаунта с этой ролью нет: билет для регистрации
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX email_codes_target ON email_codes(target, created_at);
CREATE INDEX email_codes_ip ON email_codes(ip_hash, created_at);
CREATE INDEX email_codes_created ON email_codes(created_at);
CREATE INDEX email_codes_user ON email_codes(user_id, created_at) WHERE user_id IS NOT NULL;
