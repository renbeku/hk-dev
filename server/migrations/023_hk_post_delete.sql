-- Удаление публикации HealKap насовсем. Сами таблицы hk_posts и hk_post_media у приложения защищены
-- от изменений и удаления; стереть пост можно только этой функцией (вызов — из панели владельца, с причиной в журнале).
CREATE FUNCTION hk_delete_post(p_id uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE media uuid[];
BEGIN
  PERFORM 1 FROM hk_posts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN -1; END IF;
  SELECT coalesce(array_agg(media_id), '{}') INTO media FROM hk_post_media WHERE post_id = p_id;
  DELETE FROM hk_post_media WHERE post_id = p_id;
  DELETE FROM hk_post_likes WHERE post_id = p_id;
  DELETE FROM hk_post_admin_likes WHERE post_id = p_id;
  DELETE FROM hk_post_views WHERE post_id = p_id;
  DELETE FROM hk_post_comments WHERE post_id = p_id;
  DELETE FROM hk_deliveries WHERE post_id = p_id;
  DELETE FROM hk_post_hidden WHERE post_id = p_id;
  DELETE FROM hk_media WHERE id = ANY(media);
  DELETE FROM hk_posts WHERE id = p_id;
  RETURN cardinality(media);
END $$;
REVOKE ALL ON FUNCTION hk_delete_post(uuid) FROM PUBLIC;
