-- Публикации HealKap в ленте — как обычные посты: лайки, комментарии, просмотры.
-- Лайк и просмотр — по одному от человека. При удалении аккаунта его лайки, просмотры и комментарии удаляются.
CREATE TABLE hk_post_likes (
  post_id    uuid NOT NULL REFERENCES hk_posts(id),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE hk_post_views (
  post_id    uuid NOT NULL REFERENCES hk_posts(id),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
-- Комментарий пишет участник (user_id) или сам HealKap из панели (from_hk = true, user_id пустой).
CREATE TABLE hk_post_comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL REFERENCES hk_posts(id),
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  from_hk    boolean NOT NULL DEFAULT false,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  hidden     boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_hk OR user_id IS NOT NULL)
);
CREATE INDEX hk_post_comments_post ON hk_post_comments(post_id, created_at);

-- Страница HealKap (о платформе, контакты, адрес, фото) хранится в platform_settings под ключом 'hk_page'.
INSERT INTO platform_settings(key, value) VALUES ('hk_page', '{"about":"","address":"","phone":"","email":"","website":"","hours":"","photos":[]}') ON CONFLICT DO NOTHING;
