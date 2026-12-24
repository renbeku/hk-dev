-- Кабинет медцентра, этап 1: организация, сотрудники, наборы прав, одноразовые ключи, устройства и журнал.
-- Аккаунт медцентра прежний (users.role = 'clinic'). Сотрудник входит в него под своей учётной записью.
CREATE TABLE clinics (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  number         bigint GENERATED ALWAYS AS IDENTITY UNIQUE,          -- из него строится идентификатор HK-M-000001
  status         text NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','review','active','suspended','blocked','archived')),
  legal_name     text NOT NULL,
  country        text NOT NULL DEFAULT '',
  region         text NOT NULL DEFAULT '',
  legal_address  text NOT NULL DEFAULT '',                          -- фактический адрес один: profiles.address
  reg_no         text NOT NULL DEFAULT '',
  tax_no         text NOT NULL DEFAULT '',
  license_no     text NOT NULL DEFAULT '',
  license_until  date,
  timezone       text NOT NULL DEFAULT 'Asia/Yerevan',
  currency       text NOT NULL DEFAULT 'AMD',
  lock_minutes   int  NOT NULL DEFAULT 10 CHECK (lock_minutes BETWEEN 1 AND 60),
  shared_login   boolean NOT NULL DEFAULT true,                       -- вход по общему логину и паролю медцентра
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clinic_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  name        text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clinic_roles_name ON clinic_roles(clinic_id, lower(name));

CREATE TABLE clinic_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id       uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('owner','admin','custom')),
  role_id         uuid REFERENCES clinic_roles(id) ON DELETE SET NULL,
  permissions     text[] NOT NULL DEFAULT '{}',                       -- у владельца не используется: у него все права
  status          text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','suspended','dismissed')),
  full_name       text NOT NULL,
  position        text NOT NULL DEFAULT '',
  phone_enc       text,                                               -- HK_FILE_KEY
  email_enc       text,                                               -- HK_FILE_KEY
  started_on      date,
  access_until    timestamptz,
  totp_secret     text,
  totp_last_step  bigint,
  totp_backup     text[] NOT NULL DEFAULT '{}',
  failures        int NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  terms_at        timestamptz,
  activated_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_members_clinic ON clinic_members(clinic_id);
CREATE UNIQUE INDEX clinic_one_owner ON clinic_members(clinic_id) WHERE role = 'owner' AND status <> 'dismissed';

-- Подключённые рабочие места. Одна запись: один сотрудник в одном браузере или программе.
CREATE TABLE clinic_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id    uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  member_id    uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  name         text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','blocked','removed')),
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clinic_devices_token ON clinic_devices(token_hash, member_id) WHERE status <> 'removed';
CREATE INDEX clinic_devices_clinic ON clinic_devices(clinic_id);

CREATE TABLE clinic_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id     uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  credential_id text NOT NULL UNIQUE,
  public_key    text NOT NULL,
  counter       bigint NOT NULL DEFAULT 0,
  transports    text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- Одноразовые ключи подключения. Сам ключ не хранится: lookup нужен, чтобы считать неверные попытки, code_hash для проверки.
CREATE TABLE clinic_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  member_id   uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  lookup      text NOT NULL UNIQUE,
  code_hash   text NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz
);
CREATE INDEX clinic_keys_member ON clinic_keys(member_id);

-- Незаконченный вход: подключение по ключу (key_id) или код после Passkey.
CREATE TABLE clinic_tickets (
  token_hash  text PRIMARY KEY,
  member_id   uuid NOT NULL REFERENCES clinic_members(id) ON DELETE CASCADE,
  key_id      uuid REFERENCES clinic_keys(id) ON DELETE CASCADE,
  challenge   text,
  totp_secret text,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL
);

ALTER TABLE sessions DROP CONSTRAINT sessions_kind_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_kind_check CHECK (kind IN ('app','panel','clinic'));
ALTER TABLE sessions ADD COLUMN member_id uuid REFERENCES clinic_members(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN device_id uuid REFERENCES clinic_devices(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN locked_at timestamptz;
ALTER TABLE sessions ADD CONSTRAINT sessions_clinic_check CHECK ((kind = 'clinic') = (member_id IS NOT NULL AND device_id IS NOT NULL));
CREATE INDEX sessions_member ON sessions(member_id) WHERE revoked_at IS NULL AND member_id IS NOT NULL;

-- История действий. Без внешних ключей: записи остаются после увольнения сотрудника. Менять и удалять их нельзя.
CREATE TABLE clinic_audit (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  clinic_id   uuid NOT NULL,
  member_id   uuid,
  member_name text NOT NULL DEFAULT '',
  role        text NOT NULL DEFAULT '',
  device_id   uuid,
  device_name text NOT NULL DEFAULT '',
  ip          text,
  action      text NOT NULL,
  target      text,
  before      jsonb,
  after       jsonb,
  result      text NOT NULL DEFAULT 'ok' CHECK (result IN ('ok','denied','failed'))
);
CREATE INDEX clinic_audit_clinic ON clinic_audit(clinic_id, id DESC);
CREATE FUNCTION clinic_audit_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'clinic_audit is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER clinic_audit_no_change BEFORE UPDATE OR DELETE ON clinic_audit FOR EACH ROW EXECUTE FUNCTION clinic_audit_immutable();
CREATE TRIGGER clinic_audit_no_truncate BEFORE TRUNCATE ON clinic_audit FOR EACH STATEMENT EXECUTE FUNCTION clinic_audit_immutable();
