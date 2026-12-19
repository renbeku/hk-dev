-- Надпись в шапке панели: новая надпись полностью заменяет старую, прежний текст нигде не хранится.
-- 1) Старая надпись по умолчанию (её задавали при первой установке) удаляется, если её никто не менял.
DELETE FROM platform_settings WHERE key = 'panel_title' AND value->>'text' = 'GOR ASATUROVICH';
-- 2) История настроек (для отката на дату) больше не хранит надписи: прежние тексты из неё удаляются,
--    новые туда не записываются. Откат на дату надпись не меняет.
ALTER TABLE settings_history DISABLE TRIGGER settings_history_no_change;
DELETE FROM settings_history WHERE key = 'panel_title';
ALTER TABLE settings_history ENABLE TRIGGER settings_history_no_change;
CREATE OR REPLACE FUNCTION settings_track() RETURNS trigger AS $$
BEGIN
  IF NEW.key = 'panel_title' THEN RETURN NEW; END IF;
  INSERT INTO settings_history(key, value) VALUES (NEW.key, NEW.value); RETURN NEW;
END $$ LANGUAGE plpgsql;
