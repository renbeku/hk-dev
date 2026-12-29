-- Режим чтения (решения владельца от 25.12 и 29.12.2026): новый пациент читает, но не пишет, не звонит и не записывается, пока не выполнит все шаги:
-- почта, ключ (если устройство его умеет), анкета, фото. Врача открывает проверка HealKap. Правила в src/read-only.js.
-- По умолчанию аккаунт открыт (так заводит людей панель), закрытым его создаёт регистрация, когда режим включён.
ALTER TABLE users
  ADD COLUMN opened_at         timestamptz DEFAULT now(),   -- когда аккаунт открыт; пусто: только чтение
  ADD COLUMN closed_at         timestamptz,                 -- HealKap закрыл доступ: сам аккаунт не откроется
  ADD COLUMN closed_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN closed_reason     text,
  ADD COLUMN email_verified_at timestamptz,                 -- почту подтвердили кодом из письма; смена почты отметку снимает
  ADD COLUMN no_key_at         timestamptz;                 -- устройство не умеет создать ключ: шаг засчитан без него
-- Нынешние аккаунты открыты. Врач, который ещё ждёт проверки или отклонён, откроется вместе с одобрением.
UPDATE users SET opened_at = CASE WHEN coalesce(status_before_delete, status) IN ('pending','rejected') THEN NULL ELSE created_at END;
ALTER TABLE users ADD COLUMN is_open boolean NOT NULL GENERATED ALWAYS AS (opened_at IS NOT NULL AND closed_at IS NULL) STORED;
CREATE INDEX users_read_only ON users(created_at DESC) WHERE NOT is_open;
