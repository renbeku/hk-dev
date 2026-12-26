-- Уведомления строками с фото: от кого событие и к какому товару или посту оно относится.
-- Только добавление: у прежних уведомлений эти поля пустые, они остаются со значком.
ALTER TABLE notifications
  ADD COLUMN actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN who        text CHECK (who IS NULL OR length(who) <= 200),
  ADD COLUMN product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  ADD COLUMN post_id    uuid REFERENCES hk_posts(id) ON DELETE SET NULL;
CREATE INDEX notifications_actor ON notifications(actor_id) WHERE actor_id IS NOT NULL;
CREATE INDEX notifications_product ON notifications(product_id) WHERE product_id IS NOT NULL;
CREATE INDEX notifications_post_ref ON notifications(post_id) WHERE post_id IS NOT NULL;
