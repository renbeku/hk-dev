-- Двухфакторная защита входа в приложение: код из приложения-аутентификатора (TOTP) или резервный код.
ALTER TABLE users
  ADD COLUMN totp_secret     text,          -- зашифрован ключом сервера; NULL — защита выключена
  ADD COLUMN totp_pending    text,          -- новый секрет, пока человек не подтвердил его кодом
  ADD COLUMN totp_pending_at timestamptz,
  ADD COLUMN totp_enabled_at timestamptz,
  ADD COLUMN totp_last_step  bigint,        -- последний принятый шаг: один и тот же код дважды не пройдёт
  ADD COLUMN totp_backup     text[] NOT NULL DEFAULT '{}';   -- HMAC неиспользованных резервных кодов
-- Второй шаг входа: после верного пароля выдаётся одноразовый билет на 5 минут и 5 попыток ввода кода.
CREATE TABLE mfa_tickets (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method     text NOT NULL,
  attempts   int  NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_tickets_user ON mfa_tickets(user_id);
