-- Подписок три: Free, Light и Pro. «Платины» (premium) больше нет, её аккаунты переходят на Pro. Права закрываются или открываются сразу,
-- данные не удаляются: товары сверх лимита Pro скрыты до повышения лимита. Личные исключения и сроки пробных периодов не меняются.
CREATE TEMP TABLE was_premium ON COMMIT DROP AS
  SELECT c.user_id FROM (SELECT DISTINCT ON (user_id) user_id, plan_id FROM subscriptions WHERE effective_at <= now() ORDER BY user_id, effective_at DESC) c
    JOIN users u ON u.id = c.user_id AND u.status <> 'deleted' WHERE c.plan_id = 'premium';

-- Что было у «Платины» и кто переведён, остаётся в журнале; его прежние записи не меняются.
INSERT INTO audit_log(action, target_type, target_id, before, after, reason, prev_hash, hash)
  SELECT 'plan.features', 'plan', 'premium', jsonb_object_agg(feature_key, value), '{}', 'Подписки «Платина» больше нет', '', '' FROM plan_features WHERE plan_id = 'premium' HAVING count(*) > 0;
INSERT INTO audit_log(action, target_type, target_id, before, after, reason, prev_hash, hash)
  SELECT 'plan.self', 'plan', 'premium', jsonb_build_object('prices', jsonb_agg(jsonb_build_object('plan', plan_id, 'months', months, 'amount', amount))), '{"prices":[]}', 'Подписки «Платина» больше нет', '', ''
    FROM plan_prices WHERE plan_id = 'premium' HAVING count(*) > 0;
INSERT INTO audit_log(action, target_type, target_id, before, after, reason, prev_hash, hash)
  SELECT 'subscription.change', 'user', user_id::text, '{"plan":"premium"}', '{"plan":"pro"}', 'Подписки «Платина» больше нет', '', '' FROM was_premium;
INSERT INTO notifications(user_id, kind, title, body) SELECT user_id, 'plan_changed', 'Тариф изменён', 'Ваш тариф: «Pro».' FROM was_premium;

UPDATE subscriptions SET plan_id = 'pro' WHERE plan_id = 'premium';   -- и отложенные, и пробные: даты прежние
DELETE FROM plan_prices WHERE plan_id = 'premium';
DELETE FROM plan_features WHERE plan_id = 'premium';
DELETE FROM plans WHERE id = 'premium';
UPDATE plans SET name = 'Free' WHERE id = 'free';

-- Прежние уведомления о подписке: те же названия, что теперь на экране.
UPDATE notifications SET body = replace(replace(replace(replace(body, '«Зелёная»', '«Free»'), '«Серебро»', '«Light»'), '«Золото»', '«Pro»'), '«Платина»', '«Pro»')
 WHERE kind = 'plan_changed' AND body ~ '«(Зелёная|Серебро|Золото|Платина)»';
