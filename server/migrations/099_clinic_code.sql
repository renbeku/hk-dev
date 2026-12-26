-- Второй способ входа сотрудника медцентра вместо Passkey: код из приложения аутентификатора (решение владельца от 25.12.2026).
-- Одного кода мало: он действует только на компьютере, который подключён ключом (clinic_devices: в браузере случайный секрет, в базе его хеш).
CREATE TABLE clinic_codes (
  member_id    uuid PRIMARY KEY REFERENCES clinic_members(id) ON DELETE CASCADE,
  secret       text NOT NULL,                    -- зашифрован ключом сервера (src/totp.js)
  last_step    bigint NOT NULL,                  -- последний принятый шаг: один и тот же код дважды не пройдёт
  failures     int NOT NULL DEFAULT 0,           -- неверных кодов подряд
  locked_until timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- Новый секрет, пока человек не подтвердил его первым кодом.
ALTER TABLE clinic_tickets ADD COLUMN code_secret text;
