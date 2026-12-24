-- Уведомления автору поста о лайках и комментариях.
-- Кто уже попал в уведомление о лайке: снял лайк и поставил снова, второй раз автора не беспокоим.
CREATE TABLE hk_post_like_notices (
  post_id    uuid NOT NULL REFERENCES hk_posts(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX hk_post_like_notices_user ON hk_post_like_notices(user_id);
-- Кто лайкнул пост раньше, того автор уже видел в счётчике: о старых лайках не сообщаем.
INSERT INTO hk_post_like_notices(post_id, user_id) SELECT post_id, user_id FROM hk_post_likes;

-- Уведомление о посте или комментарии ведёт на «post:<пост>» или «post:<пост>:<комментарий>».
CREATE INDEX notifications_post ON notifications(open) WHERE kind IN ('post_like', 'post_comment', 'comment_reply');

-- Комментарий удалён или скрыт модератором, пост удалён: уведомление с этим текстом тоже исчезает.
CREATE FUNCTION hk_comment_notice_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications WHERE kind IN ('post_like', 'post_comment', 'comment_reply') AND open = 'post:' || OLD.post_id || ':' || OLD.id;
  RETURN NULL;
END $$;
CREATE TRIGGER hk_comment_notice_deleted AFTER DELETE ON hk_post_comments FOR EACH ROW EXECUTE FUNCTION hk_comment_notice_gone();
CREATE TRIGGER hk_comment_notice_hidden AFTER UPDATE OF hidden ON hk_post_comments FOR EACH ROW WHEN (NEW.hidden AND NOT OLD.hidden) EXECUTE FUNCTION hk_comment_notice_gone();
CREATE FUNCTION hk_post_notice_gone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM notifications WHERE kind IN ('post_like', 'post_comment', 'comment_reply') AND open = 'post:' || OLD.id;
  RETURN NULL;
END $$;
CREATE TRIGGER hk_post_notice_deleted AFTER DELETE ON hk_posts FOR EACH ROW EXECUTE FUNCTION hk_post_notice_gone();
