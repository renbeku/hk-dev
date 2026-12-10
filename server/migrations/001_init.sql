-- HealKap backend: начальная схема. Запускается от владельца БД (HK_MIGRATE_DATABASE_URL).

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role          text NOT NULL CHECK (role IN ('patient','doctor','clinic','admin','superadmin')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','revoked')),
  display_name  text NOT NULL DEFAULT '',
  phone_hash    text UNIQUE,            -- HMAC номера: для поиска
  phone_enc     text,                   -- номер в гибридном шифровании
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- Только один суперадмин (первая версия: один именной аккаунт владельца).
CREATE UNIQUE INDEX one_superadmin ON users ((role)) WHERE role = 'superadmin';

CREATE TABLE admin_profiles (
  user_id      uuid PRIMARY KEY REFERENCES users(id),
  permissions  text[] NOT NULL DEFAULT '{}',
  invited_by   uuid REFERENCES users(id),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Сеансы приложения (SMS) и панели (passkey). Токены хранятся только как SHA-256.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  kind         text NOT NULL CHECK (kind IN ('app','panel')),
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  stepup_until timestamptz,
  revoked_at   timestamptz,
  ip           text,
  user_agent   text
);
CREATE INDEX sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;

CREATE TABLE webauthn_credentials (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id),
  credential_id  text NOT NULL UNIQUE,    -- base64url
  public_key     text NOT NULL,           -- base64url
  counter        bigint NOT NULL DEFAULT 0,
  transports     text[] NOT NULL DEFAULT '{}',
  label          text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,
  revoked_at     timestamptz
);

-- Одноразовые вызовы WebAuthn и ссылки регистрации ключа.
CREATE TABLE webauthn_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id),
  purpose     text NOT NULL,              -- register | login | stepup
  challenge   text NOT NULL,
  session_id  uuid,
  expires_at  timestamptz NOT NULL
);
CREATE TABLE enrollment_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id),
  purpose     text NOT NULL CHECK (purpose IN ('owner_setup','admin_invite','recovery')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- Коды восстановления владельца (только хеши, одноразовые).
CREATE TABLE recovery_codes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users(id),
  code_hash text NOT NULL,
  used_at   timestamptz
);
CREATE TABLE recovery_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  eligible_at  timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cancelled','completed')),
  note         text
);

-- Состояние владельца: «охлаждение» после смены ключей запрещает глобальные изменения.
CREATE TABLE owner_state (
  user_id            uuid PRIMARY KEY REFERENCES users(id),
  global_lock_until  timestamptz
);

-- Профили врачей и клиник.
CREATE TABLE profiles (
  user_id        uuid PRIMARY KEY REFERENCES users(id),
  kind           text NOT NULL CHECK (kind IN ('doctor','clinic')),
  verified       boolean NOT NULL DEFAULT false,
  verified_at    timestamptz,
  verified_by    uuid REFERENCES users(id),
  verify_status  text NOT NULL DEFAULT 'none' CHECK (verify_status IN ('none','requested','recommended','rejected')),
  verify_note    text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id     uuid NOT NULL REFERENCES profiles(user_id),
  author_id      uuid NOT NULL REFERENCES users(id),
  rating         int  NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body           text NOT NULL,
  status         text NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden')),
  hidden_reason  text,
  hidden_by      uuid REFERENCES users(id),
  hidden_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Жалобы: только материалы, которые пользователь сам передал на проверку.
CREATE TABLE complaints (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id   uuid NOT NULL REFERENCES users(id),
  target_type   text NOT NULL CHECK (target_type IN ('review','profile','message','content')),
  target_id     text NOT NULL,
  severity      text NOT NULL DEFAULT 'normal' CHECK (severity IN ('normal','serious')),
  text          text NOT NULL DEFAULT '',
  submitted_materials jsonb NOT NULL DEFAULT '[]',
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','appeal')),
  resolution    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE support_tickets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  subject    text NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Тарифы и возможности: всё настраивается в панели.
CREATE TABLE plans (
  id    text PRIMARY KEY,                 -- free | light | pro
  name  text NOT NULL,
  rank  int NOT NULL
);
CREATE TABLE features (
  key         text PRIMARY KEY,
  title       text NOT NULL,
  value_type  text NOT NULL CHECK (value_type IN ('bool','int')),
  protected   boolean NOT NULL DEFAULT false   -- защищённые возможности тариф менять не может
);
CREATE TABLE plan_features (
  plan_id     text NOT NULL REFERENCES plans(id),
  feature_key text NOT NULL REFERENCES features(key),
  value       jsonb NOT NULL,
  PRIMARY KEY (plan_id, feature_key)
);
CREATE TABLE account_feature_overrides (
  user_id     uuid NOT NULL REFERENCES users(id),
  feature_key text NOT NULL REFERENCES features(key),
  value       jsonb NOT NULL,
  until       timestamptz,
  PRIMARY KEY (user_id, feature_key)
);
CREATE TABLE subscriptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  plan_id       text NOT NULL REFERENCES plans(id),
  effective_at  timestamptz NOT NULL,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subs_user ON subscriptions(user_id, effective_at DESC);

CREATE TABLE platform_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  body       text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE broadcasts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  body       text NOT NULL,
  audience   text NOT NULL CHECK (audience IN ('all','patients','doctors','clinics')),
  recipients int NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Запросы на удаление данных по закону. Автоматического стирания нет.
CREATE TABLE deletion_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  status      text NOT NULL DEFAULT 'received' CHECK (status IN ('received','verifying','approved','rejected','executed')),
  received_at timestamptz NOT NULL DEFAULT now(),
  due_at      timestamptz NOT NULL,
  decision_note text
);

-- Журнал действий: только добавление. Цепочка хешей считается в самой БД.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  before      jsonb,
  after       jsonb,
  reason      text,
  result      text NOT NULL DEFAULT 'ok' CHECK (result IN ('ok','denied','failed')),
  ip          text,
  prev_hash   text NOT NULL,
  hash        text NOT NULL
);

CREATE FUNCTION audit_chain() RETURNS trigger AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(7001);
  SELECT hash INTO last_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(last_hash, repeat('0', 64));
  NEW.ts := clock_timestamp();
  NEW.hash := encode(sha256(convert_to(
    NEW.prev_hash || '|' || extract(epoch from NEW.ts)::text || '|' || coalesce(NEW.actor_id::text,'') || '|' ||
    coalesce(NEW.actor_role,'') || '|' || NEW.action || '|' || coalesce(NEW.target_type,'') || '|' ||
    coalesce(NEW.target_id,'') || '|' || coalesce(NEW.before::text,'') || '|' || coalesce(NEW.after::text,'') || '|' ||
    coalesce(NEW.reason,'') || '|' || NEW.result, 'UTF8')), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_chain_ins BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_chain();

CREATE FUNCTION audit_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_immutable();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_immutable();

-- Начальные данные: тарифы и возможности.
INSERT INTO plans VALUES ('free','Бесплатный',0),('light','Light',1),('pro','Pro',2);
INSERT INTO features VALUES
  ('chat.reply',          'Переписка с пациентами (всегда включена)', 'bool', true),
  ('profile.extended',    'Расширенный профиль (фото, услуги, график)', 'bool', false),
  ('booking',             'Запись на приём', 'bool', false),
  ('stats',               'Статистика профиля', 'bool', false),
  ('staff.seats',         'Сотрудники в аккаунте клиники', 'int', false),
  ('support.priority',    'Повышенный приоритет поддержки', 'bool', false),
  ('marketplace.publish', 'Публикация товаров и чекапов в маркетплейсе', 'bool', false),
  ('capsule.priority',    'Приоритет в бегущей строке капсул', 'bool', false);
INSERT INTO plan_features VALUES
  ('free','chat.reply','true'),('light','chat.reply','true'),('pro','chat.reply','true'),
  ('free','profile.extended','false'),('light','profile.extended','true'),('pro','profile.extended','true'),
  ('free','booking','false'),('light','booking','true'),('pro','booking','true'),
  ('free','stats','false'),('light','stats','true'),('pro','stats','true'),
  ('free','staff.seats','1'),('light','staff.seats','3'),('pro','staff.seats','20'),
  ('free','support.priority','false'),('light','support.priority','false'),('pro','support.priority','true'),
  ('free','marketplace.publish','false'),('light','marketplace.publish','true'),('pro','marketplace.publish','true'),
  ('free','capsule.priority','false'),('light','capsule.priority','false'),('pro','capsule.priority','true');
INSERT INTO platform_settings(key,value) VALUES
  ('maintenance','{"enabled":false,"message":""}'),
  ('disabled_features','[]'),
  ('theme','{"day":{"type":"color","value":"#f2f6fb"},"night":{"type":"color","value":"#0b1220"}}');
