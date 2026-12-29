-- В HealMarket продают только учреждения (решение владельца от 29.12.2026): товары, которые выставили врачи, удаляются.
-- Чей товар, решает роль аккаунта продавца (users.role), поэтому товары медцентров не затронуты, даже если врач в нём работает.
-- Заказы остаются у врача и покупателя: в них снимок названия и цены. Фото, корзины и избранное удаляются вместе с товаром (ON DELETE CASCADE).
CREATE TEMP TABLE gone ON COMMIT DROP AS
  SELECT p.id, p.seller_id, p.title, p.status, u.demo FROM products p JOIN users u ON u.id = p.seller_id WHERE u.role = 'doctor';

-- Врачу: сколько удалено и что делать с заказами.
INSERT INTO notifications(user_id, kind, title, body, open)
  SELECT g.seller_id, 'product_removed', 'Ваши товары удалены из HealMarket',
    'Теперь там продают только медцентры.' || CASE WHEN o.active > 0 THEN ' Завершите оставшиеся заказы покупателей.' ELSE '' END || ' Удалено товаров: ' || count(*) || '.',
    CASE WHEN o.total > 0 THEN 'sales' END
  FROM gone g JOIN users u ON u.id = g.seller_id AND u.status <> 'deleted' AND NOT u.demo,
    LATERAL (SELECT count(*) AS total, count(*) FILTER (WHERE status NOT IN ('done','cancelled')) AS active FROM orders WHERE seller_id = g.seller_id) o
  GROUP BY g.seller_id, o.total, o.active;

-- Покупателю: что пропало из корзины и избранного. Товары, которые он и так не видел (не опубликованы), не называем.
INSERT INTO notifications(user_id, kind, title, body)
  SELECT user_id, 'product_gone', 'Товары убраны из корзины и избранного',
    'Теперь в HealMarket продают только медцентры. Убраны: ' || string_agg('«' || title || '»', ', ' ORDER BY n) FILTER (WHERE n <= 5) || CASE WHEN count(*) > 5 THEN ' и ещё ' || count(*) - 5 ELSE '' END
      || '.'
  FROM (SELECT s.user_id, g.title, row_number() OVER (PARTITION BY s.user_id ORDER BY g.title, g.id) AS n
          FROM market_saved s JOIN gone g ON g.id = s.product_id AND g.status = 'published' JOIN users u ON u.id = s.user_id AND u.status <> 'deleted') x
  GROUP BY user_id;

-- Жалобы на эти товары решать больше незачем, они остаются в истории.
UPDATE complaints SET status = 'resolved', resolution = 'Товар удалён: врачи больше не продают в HealMarket'
  WHERE target_type = 'product' AND status <> 'resolved' AND target_id IN (SELECT id::text FROM gone);

INSERT INTO audit_log(action, target_type, target_id, before, after, reason, prev_hash, hash)
  SELECT 'market.doctors_removed', 'market', NULL, jsonb_build_object('products', count(*), 'sellers', count(DISTINCT seller_id)), '{"products":0}', 'Врачи больше не продают в HealMarket', '', ''
    FROM gone HAVING count(*) > 0;

DELETE FROM products WHERE id IN (SELECT id FROM gone);
DELETE FROM product_photos WHERE product_id IS NULL AND owner_id IN (SELECT id FROM users WHERE role = 'doctor');

UPDATE features SET title = 'Публикация товаров и чекапов в HealMarket (только медцентры)' WHERE key = 'marketplace.publish';
UPDATE features SET title = 'Сколько товаров медцентр может держать в HealMarket' WHERE key = 'marketplace.items';
