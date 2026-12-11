-- Фон панели для администраторов. Задаёт только суперадмин. null = как у суперадмина (panel_bg).
INSERT INTO platform_settings(key, value) VALUES ('admin_panel_bg', '{"url":null}') ON CONFLICT (key) DO NOTHING;
