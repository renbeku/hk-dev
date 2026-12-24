-- Код из 6 цифр открывает закрытый экран рабочего места. Вход и важные действия по-прежнему требуют Passkey или код из приложения.
ALTER TABLE clinic_members ADD COLUMN pin_hash text;                       -- HMAC ключом сервера
ALTER TABLE sessions ADD COLUMN pin_tries int NOT NULL DEFAULT 0;          -- неверные коды подряд; после пяти код на этом сеансе не действует
-- Экран закрывается через 5 минут без действий. Медцентры, которые выбрали своё время, не меняем.
ALTER TABLE clinics ALTER COLUMN lock_minutes SET DEFAULT 5;
UPDATE clinics SET lock_minutes = 5 WHERE lock_minutes = 10;
