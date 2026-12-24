-- Premium: лимит товаров маркетплейса. Тариф скопирован из Pro (011) раньше, чем появился лимит (032), поэтому
-- у него не было значения (читается как 0) и товары не публиковались. Лимит, заданный владельцем в панели, не меняется.
INSERT INTO plan_features(plan_id, feature_key, value) VALUES ('premium', 'marketplace.items', '1000')
ON CONFLICT (plan_id, feature_key) DO UPDATE SET value = EXCLUDED.value WHERE plan_features.value = '0'::jsonb;

-- Запись на приём: раньше сервер эту возможность не проверял, и к врачам на бесплатном тарифе записывались.
-- Теперь проверяет. Чтобы запись у них не пропала с обновлением, возможность включена; выключить её можно
-- в панели («Подписки»), и теперь это действует.
UPDATE plan_features SET value = 'true' WHERE plan_id = 'free' AND feature_key = 'booking';
