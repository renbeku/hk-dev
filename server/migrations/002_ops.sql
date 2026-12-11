-- Этап 2: аккаунты, роли админов, записи, тарифы услуг и акции, статистика, лицензии, откат настроек.
-- В записях хранятся только данные о факте приёма (кто, когда, тип, статус, цена). Содержимое приёмов, чатов и файлов сюда не попадает.

ALTER TABLE profiles ADD COLUMN specialty text NOT NULL DEFAULT '';

CREATE TABLE admin_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  permissions text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE admin_profiles ADD COLUMN role_id uuid REFERENCES admin_roles(id);

INSERT INTO admin_roles(name, description, permissions) VALUES
  ('Главный модератор', 'Управление модерацией и пользователями', '{moderate,complaints,verify_review,accounts}'),
  ('Контент-админ',     'Модерация фото, документов, описаний',    '{moderate,verify_review}'),
  ('Финансовый админ',  'Статистика и записи, без правки тарифов', '{stats,records}');

CREATE TABLE appointments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id  uuid NOT NULL REFERENCES users(id),
  patient_id uuid NOT NULL REFERENCES users(id),
  starts_at  timestamptz NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('online','offline')),
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','done','cancelled')),
  service    text NOT NULL DEFAULT '',
  price_minor bigint NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX appointments_starts ON appointments(starts_at DESC);

CREATE TABLE service_tariffs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('online','offline','other')),
  duration_min   int  NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 600),
  price_minor    bigint NOT NULL CHECK (price_minor >= 0),
  currency       text NOT NULL DEFAULT 'RUB' CHECK (currency IN ('RUB','AMD','USD','EUR')),
  commission_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (commission_pct BETWEEN 0 AND 100),
  vat_pct        numeric(5,2) NOT NULL DEFAULT 0  CHECK (vat_pct BETWEEN 0 AND 100),
  description    text NOT NULL DEFAULT '',
  restrictions   text NOT NULL DEFAULT '',
  active         boolean NOT NULL DEFAULT true,
  archived       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE promos (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL,
  code         text UNIQUE,
  discount_pct numeric(5,2) NOT NULL CHECK (discount_pct > 0 AND discount_pct <= 100),
  valid_until  date,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE license_docs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holder_id   uuid REFERENCES users(id),
  holder_name text NOT NULL,
  doc_type    text NOT NULL,
  number      text NOT NULL,
  valid_until date,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','valid','rejected')),
  reviewed_by uuid REFERENCES users(id),
  review_note text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- История настроек платформы: основа для отката настроек на дату. Только добавление.
CREATE TABLE settings_history (
  id         bigserial PRIMARY KEY,
  key        text NOT NULL,
  value      jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX settings_history_key_at ON settings_history(key, changed_at DESC);
INSERT INTO settings_history(key, value, changed_at) SELECT key, value, '-infinity' FROM platform_settings;
CREATE FUNCTION settings_track() RETURNS trigger AS $$
BEGIN INSERT INTO settings_history(key, value) VALUES (NEW.key, NEW.value); RETURN NEW; END $$ LANGUAGE plpgsql;
CREATE TRIGGER settings_track_t AFTER INSERT OR UPDATE ON platform_settings FOR EACH ROW EXECUTE FUNCTION settings_track();
CREATE FUNCTION settings_history_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'settings_history is append-only'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER settings_history_no_change BEFORE UPDATE OR DELETE ON settings_history FOR EACH ROW EXECUTE FUNCTION settings_history_immutable();
