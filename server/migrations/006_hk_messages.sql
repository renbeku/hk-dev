-- Сообщения от имени аккаунта HealKap: в чат и/или в ленту, всем или выбранным людям, с вложениями.
-- Вложения хранятся в базе (переезжают вместе с резервной копией БД). Это служебные материалы платформы, не медицинские данные.
CREATE TABLE hk_media (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('image','video','audio','document')),
  mime       text NOT NULL,
  name       text NOT NULL,
  size       int  NOT NULL CHECK (size > 0),
  data       bytea NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hk_posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channels   text[] NOT NULL CHECK (channels <@ ARRAY['chat','feed']::text[] AND cardinality(channels) >= 1),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  location   jsonb,
  audience   jsonb NOT NULL,
  recipients int NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hk_post_media (
  post_id  uuid NOT NULL REFERENCES hk_posts(id),
  media_id uuid NOT NULL UNIQUE REFERENCES hk_media(id),
  pos      int  NOT NULL,
  PRIMARY KEY (post_id, media_id)
);
CREATE TABLE hk_deliveries (
  post_id    uuid NOT NULL REFERENCES hk_posts(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX hk_deliveries_user ON hk_deliveries(user_id, created_at DESC);
