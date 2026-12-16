-- Лайк публикации из панели владельца: ставится от имени HealKap, учитывается в общем счётчике лайков.
CREATE TABLE hk_post_admin_likes (
  post_id    uuid NOT NULL REFERENCES hk_posts(id),
  admin_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, admin_id)
);
