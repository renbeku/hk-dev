-- Надпись в шапке Главной (имя владельца), редактируется в «Настройках».
INSERT INTO platform_settings(key, value) VALUES ('panel_title', '{"text":"GOR ASATUROVICH"}') ON CONFLICT (key) DO NOTHING;
