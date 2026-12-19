-- Сквозное шифрование переписки (E2EE). Ключ создаёт телефон пользователя, сервер хранит только открытые части ключа.
-- Закрытый ключ сервер не получает никогда; резервная копия (backup) зашифрована кодом восстановления, который знает только пользователь.
CREATE TABLE e2ee_keys (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enc_pub    text NOT NULL CHECK (char_length(enc_pub) <= 200),   -- открытый ключ для шифрования (ECDH P-256, raw, base64)
  sig_pub    text NOT NULL CHECK (char_length(sig_pub) <= 200),   -- открытый ключ подписи (ECDSA P-256, raw, base64)
  backup     text CHECK (backup IS NULL OR char_length(backup) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Подключение нового устройства: новое устройство присылает временный открытый ключ, уже подключённое устройство
-- после подтверждения человеком присылает ему ключ переписки, зашифрованный этим временным ключом (box). Живёт 15 минут.
CREATE TABLE e2ee_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pub        text NOT NULL CHECK (char_length(pub) <= 200),
  agent      text NOT NULL DEFAULT '' CHECK (char_length(agent) <= 200),
  box        text CHECK (box IS NULL OR char_length(box) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX e2ee_links_user ON e2ee_links(user_id, created_at);

-- Зашифрованное сообщение: текст, ответ, геолокация и ключ вложения лежат внутри enc; body, reply, location пустые.
ALTER TABLE chat_messages ADD COLUMN enc text CHECK (enc IS NULL OR char_length(enc) <= 32000);
-- Зашифрованное вложение: сервер хранит непонятный набор байтов, настоящие тип и имя — внутри сообщения.
ALTER TABLE chat_media ADD COLUMN enc boolean NOT NULL DEFAULT false;
