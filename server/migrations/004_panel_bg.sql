-- Фон самой панели (не путать с фоном приложения для пользователей). null = стандартный.
INSERT INTO platform_settings(key, value) VALUES ('panel_bg', '{"url":null}') ON CONFLICT (key) DO NOTHING;
