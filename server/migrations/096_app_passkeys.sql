-- Ключи доступа (Passkey) пациентов и врачей. Отдельно от ключей панели (webauthn_credentials) и кабинета медцентра (clinic_credentials).
CREATE TABLE app_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id text NOT NULL UNIQUE,
  public_key    text NOT NULL,
  counter       bigint NOT NULL DEFAULT 0,
  transports    text[] NOT NULL DEFAULT '{}',
  label         text NOT NULL DEFAULT '',        -- устройство, на котором ключ создан
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX app_credentials_user ON app_credentials(user_id) WHERE revoked_at IS NULL;
-- Код из письма подтверждает ещё и опасные действия вошедшего человека: таким кодом войти нельзя, и наоборот.
ALTER TABLE email_codes ADD COLUMN purpose text NOT NULL DEFAULT 'login' CHECK (purpose IN ('login', 'confirm'));
-- Неудачи подряд на шаге кода 2FA и при подтверждении личности: отдельно от login_failures, которые копит любой, кто знает логин.
ALTER TABLE users ADD COLUMN step_failures integer NOT NULL DEFAULT 0;
