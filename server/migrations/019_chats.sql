-- Переписка людей в приложении: пациент (или другой аккаунт) пишет врачу или медцентру, тот отвечает.
-- Это клиническая переписка: панель (включая владельца) её не читает, отдельных маршрутов панели для неё нет.
CREATE TABLE chats (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  starter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- кто начал переписку
  pro_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, -- врач или медцентр, которому написали
  created_at timestamptz NOT NULL DEFAULT now(),
  last_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (starter_id <> pro_id),
  UNIQUE (starter_id, pro_id)
);
CREATE INDEX chats_starter ON chats(starter_id, last_at DESC);
CREATE INDEX chats_pro ON chats(pro_id, last_at DESC);

CREATE TABLE chat_media (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id    uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('image','video','audio','document')),
  mime       text NOT NULL,
  name       text NOT NULL,
  size       int  NOT NULL CHECK (size > 0),
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chat_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id    uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('text','photo','video','voice','doc','geo')),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  reply      jsonb,
  location   jsonb,
  duration   int,
  media_id   uuid UNIQUE REFERENCES chat_media(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX chat_messages_chat ON chat_messages(chat_id, created_at);
CREATE INDEX chat_messages_unread ON chat_messages(chat_id, sender_id) WHERE read_at IS NULL;
