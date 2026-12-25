-- Отключение устройства от переписки закрывает и его вход в аккаунт, поэтому запоминаем, с какими сеансами работало устройство.
-- Пустой список: устройство не открывалось после обновления, связь появится при следующем запуске.
CREATE TABLE e2ee_device_sessions (
  device_id  uuid NOT NULL REFERENCES e2ee_devices(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, session_id)
);
CREATE INDEX e2ee_device_sessions_session ON e2ee_device_sessions(session_id);

-- Сеанс устройства завершили с другого: ключ на нём ещё прежний, его пора сменить. Новый вход на этом устройстве отметку снимает.
ALTER TABLE e2ee_devices ADD COLUMN cut_at timestamptz;

-- Вместе с новым ключом едут прежние (ими зашифрованы «Мои документы» и копия истории). При смене ключа у всех их станет больше двенадцати.
ALTER TABLE e2ee_keys   DROP CONSTRAINT e2ee_keys_backup_check, ADD CONSTRAINT e2ee_keys_backup_check CHECK (backup IS NULL OR char_length(backup) <= 24000);
ALTER TABLE e2ee_links  DROP CONSTRAINT e2ee_links_box_check,   ADD CONSTRAINT e2ee_links_box_check   CHECK (box IS NULL OR char_length(box) <= 24000);
ALTER TABLE e2ee_rekeys DROP CONSTRAINT e2ee_rekeys_box_check,  ADD CONSTRAINT e2ee_rekeys_box_check  CHECK (char_length(box) <= 24000);
