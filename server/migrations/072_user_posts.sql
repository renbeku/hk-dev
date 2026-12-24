-- Посты врачей и медцентров в ленте. Сначала пост проверяет модератор, затем он становится обычной публикацией ленты (hk_posts с автором):
-- лайки, комментарии и просмотры у всех публикаций общие.
INSERT INTO features(key, title, value_type, protected) VALUES ('feed.publish', 'Посты в ленте', 'bool', false);
INSERT INTO plan_features(plan_id, feature_key, value) SELECT id, 'feed.publish', to_jsonb(id <> 'free') FROM plans;

ALTER TABLE hk_posts ADD COLUMN author_id uuid REFERENCES users(id);   -- пусто: пост HealKap
CREATE INDEX hk_posts_author ON hk_posts(author_id, created_at DESC) WHERE author_id IS NOT NULL;

CREATE TABLE user_posts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body         text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','rejected','published','blocked')),
  note         text,                                                  -- причина отказа или снятия
  post_id      uuid UNIQUE REFERENCES hk_posts(id) ON DELETE CASCADE, -- публикация в ленте
  submitted_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  decided_at   timestamptz,
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX user_posts_author ON user_posts(author_id, submitted_at DESC);
CREATE INDEX user_posts_queue ON user_posts(submitted_at) WHERE status = 'pending';

-- Фото до проверки. После одобрения они переезжают в hk_media.
CREATE TABLE user_post_photos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    uuid REFERENCES user_posts(id) ON DELETE CASCADE,        -- пусто: фото загружено, пост ещё не отправлен
  pos        int  NOT NULL DEFAULT 0,
  mime       text NOT NULL,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE user_post_photos ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE INDEX user_post_photos_post ON user_post_photos(post_id, pos);
