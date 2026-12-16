-- Комментарии к публикациям HealKap: ответы на комментарий и лайки комментариев.
-- Ответ хранит ссылку на комментарий, на который отвечают; если тот удалён, ответ остаётся в общем списке.
ALTER TABLE hk_post_comments ADD COLUMN reply_to uuid REFERENCES hk_post_comments(id) ON DELETE SET NULL;
CREATE INDEX hk_post_comments_reply_idx ON hk_post_comments(reply_to);
-- Лайк комментария: от участника приложения или от имени HealKap (тогда user_id — администратор панели).
CREATE TABLE hk_comment_likes (
  comment_id uuid NOT NULL REFERENCES hk_post_comments(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_hk    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);
