-- Прямая секретность (как в Signal): у каждого устройства свой ключ, предварительные ключи для начала сессии
-- и «храповик» (Double Ratchet) на телефонах — ключ меняется с каждым сообщением. Сервер хранит только открытые части.
CREATE TABLE e2ee_devices (
  id           uuid PRIMARY KEY,                                   -- создаёт само устройство
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ik           text NOT NULL CHECK (char_length(ik) <= 200),       -- ключ устройства (ECDH P-256, открытый)
  cert         text NOT NULL CHECK (char_length(cert) <= 200),     -- подпись ключа устройства ключом аккаунта
  name         text NOT NULL DEFAULT '' CHECK (char_length(name) <= 80),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE INDEX e2ee_devices_user ON e2ee_devices(user_id) WHERE revoked_at IS NULL;

-- Предварительные ключи устройства: spk — подписанный (меняется раз в неделю), opk — одноразовые (выдаются по одному).
CREATE TABLE e2ee_prekeys (
  device_id  uuid NOT NULL REFERENCES e2ee_devices(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('spk', 'opk')),
  key_id     int  NOT NULL CHECK (key_id >= 0),
  pub        text NOT NULL CHECK (char_length(pub) <= 200),
  sig        text CHECK (sig IS NULL OR char_length(sig) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, kind, key_id)
);

-- Резервная копия истории (по желанию, при созданном коде восстановления): каждое сообщение зашифровано ключом истории,
-- который знают только устройства пользователя и код восстановления.
CREATE TABLE e2ee_history (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  blob       text NOT NULL CHECK (char_length(blob) <= 40000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);

-- Перенос истории на новое устройство при подключении: части, зашифрованные временным ключом этого подключения.
CREATE TABLE e2ee_transfer (
  link_id uuid NOT NULL REFERENCES e2ee_links(id) ON DELETE CASCADE,
  seq     int  NOT NULL CHECK (seq >= 0 AND seq < 2000),
  blob    text NOT NULL CHECK (char_length(blob) <= 1000000),
  PRIMARY KEY (link_id, seq)
);
ALTER TABLE e2ee_links ADD COLUMN parts int CHECK (parts IS NULL OR parts BETWEEN 0 AND 2000);
