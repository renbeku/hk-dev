-- Чат сотрудников учреждения: общий и личные. Текст, имена файлов и сами файлы шифруются на компьютерах сотрудников (HKS), сервер хранит только шифр.
-- Личную переписку видят только двое, владельцу учреждения она закрыта.
CREATE TABLE clinic_chats (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  a          uuid REFERENCES clinic_members(id) ON DELETE CASCADE,   -- пусто: общий чат учреждения
  b          uuid REFERENCES clinic_members(id) ON DELETE CASCADE,
  last_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((a IS NULL AND b IS NULL) OR a < b)
);
CREATE UNIQUE INDEX clinic_chats_all ON clinic_chats(clinic_id) WHERE a IS NULL;
CREATE UNIQUE INDEX clinic_chats_pair ON clinic_chats(a, b) WHERE a IS NOT NULL;

-- Открытые ключи сотрудника на одном рабочем месте. unlock: чем закрыты его закрытые ключи на самом компьютере; без входа этого сотрудника их не открыть.
CREATE TABLE clinic_chat_devices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id  uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  device_id  uuid NOT NULL REFERENCES clinic_devices(id) ON DELETE CASCADE,
  enc_pub    text NOT NULL,
  sig_pub    text NOT NULL,
  self_sig   text NOT NULL,
  unlock     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX clinic_chat_devices_one ON clinic_chat_devices(member_id, device_id) WHERE revoked_at IS NULL;

-- Кто из коллег подтвердил новый компьютер.
CREATE TABLE clinic_chat_vouches (
  key_id     uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  by_key     uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  sig        text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, by_key)
);

-- Ключи чата по номерам. members: кому открыты сообщения под этим ключом. Состав сменился, и следующее сообщение требует нового ключа.
CREATE TABLE clinic_chat_keys (
  chat_id    uuid NOT NULL REFERENCES clinic_chats(id) ON DELETE CASCADE,
  n          int  NOT NULL,
  members    uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, n)
);
CREATE TABLE clinic_chat_wraps (
  chat_id    uuid NOT NULL,
  n          int  NOT NULL,
  key_id     uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  by_key     uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  wrap       text NOT NULL,
  sig        text NOT NULL,
  PRIMARY KEY (chat_id, n, key_id),
  FOREIGN KEY (chat_id, n) REFERENCES clinic_chat_keys(chat_id, n) ON DELETE CASCADE
);
CREATE INDEX clinic_chat_wraps_key ON clinic_chat_wraps(key_id);

CREATE TABLE clinic_chat_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id    uuid NOT NULL REFERENCES clinic_chats(id) ON DELETE CASCADE,
  member_id  uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE clinic_chat_files ALTER COLUMN data SET STORAGE EXTERNAL;

CREATE TABLE clinic_chat_messages (
  id         uuid PRIMARY KEY,   -- номер придумывает компьютер отправителя: он входит в подпись
  seq        bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  chat_id    uuid NOT NULL REFERENCES clinic_chats(id) ON DELETE CASCADE,
  n          int  NOT NULL,
  member_id  uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  key_id     uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  enc        text,
  sig        text,
  file_id    uuid REFERENCES clinic_chat_files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid,
  FOREIGN KEY (chat_id, n) REFERENCES clinic_chat_keys(chat_id, n)
);
CREATE INDEX clinic_chat_messages_chat ON clinic_chat_messages(chat_id, seq);
CREATE INDEX clinic_chat_messages_file ON clinic_chat_messages(file_id) WHERE file_id IS NOT NULL;

CREATE TABLE clinic_chat_reads (
  chat_id    uuid NOT NULL REFERENCES clinic_chats(id) ON DELETE CASCADE,
  member_id  uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  seq        bigint NOT NULL,
  PRIMARY KEY (chat_id, member_id)
);
