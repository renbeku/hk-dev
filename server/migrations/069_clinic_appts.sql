-- Кабинет медцентра, этап 2, часть 2: запись к врачу в медцентре и пациенты без аккаунта HealKap.
-- Записи остаются в одной таблице appointments: врач, пациент, медцентр и панель видят одно и то же.
CREATE TABLE clinic_patients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  number     bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,   -- пусто: у пациента нет аккаунта
  name       text NOT NULL,
  phone_enc  text,                                           -- ключ HK_FILE_KEY, как у сотрудников
  phone_hash text,                                           -- HMAC: поиск по номеру без его хранения в открытом виде
  birth_enc  text,
  note_enc   text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clinic_patients_user ON clinic_patients(clinic_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX clinic_patients_phone ON clinic_patients(clinic_id, phone_hash);
CREATE INDEX clinic_patients_name ON clinic_patients(clinic_id, lower(name));

ALTER TABLE appointments ALTER COLUMN patient_id DROP NOT NULL;
ALTER TABLE appointments DROP CONSTRAINT appointments_status_check;
ALTER TABLE appointments
  ADD COLUMN number            bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN clinic_id         uuid REFERENCES clinics(user_id) ON DELETE CASCADE,          -- пусто: запись не через кабинет медцентра
  ADD COLUMN clinic_patient_id uuid REFERENCES clinic_patients(id) ON DELETE CASCADE,
  ADD COLUMN branch_id         uuid REFERENCES clinic_branches(id) ON DELETE SET NULL,
  ADD COLUMN room_id           uuid REFERENCES clinic_rooms(id) ON DELETE SET NULL,
  ADD COLUMN source            text CHECK (source IN ('phone','visit','referral','site','other')),
  -- Цены медцентра в его валюте. Отдельно от price_minor: по нему панель считает оборот платформы.
  ADD COLUMN clinic_price      bigint NOT NULL DEFAULT 0 CHECK (clinic_price >= 0),
  ADD COLUMN clinic_discount   bigint NOT NULL DEFAULT 0 CHECK (clinic_discount >= 0),
  ADD COLUMN comment_enc       text,
  ADD COLUMN member_id         uuid REFERENCES clinic_members(id) ON DELETE SET NULL,
  ADD COLUMN ver               int NOT NULL DEFAULT 1,
  ADD CONSTRAINT appointments_status_check CHECK (status IN ('new','pending','confirmed','arrived','started','done','cancelled','no_show')),
  ADD CONSTRAINT appointments_who CHECK (patient_id IS NOT NULL OR clinic_patient_id IS NOT NULL),
  ADD CONSTRAINT appointments_clinic CHECK ((clinic_id IS NULL) = (clinic_patient_id IS NULL)),
  ADD CONSTRAINT appointments_discount CHECK (clinic_discount <= clinic_price);
CREATE UNIQUE INDEX appointments_number ON appointments(number);
CREATE INDEX appointments_clinic_time ON appointments(clinic_id, starts_at) WHERE clinic_id IS NOT NULL;
CREATE INDEX appointments_clinic_patient ON appointments(clinic_patient_id, starts_at) WHERE clinic_patient_id IS NOT NULL;

-- История одной записи: кто и что сделал. Причина зашифрована: в ней бывает сказано о здоровье.
CREATE TABLE clinic_appt_log (
  id         bigserial PRIMARY KEY,
  appt_id    uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  ts         timestamptz NOT NULL DEFAULT now(),
  who        text NOT NULL,
  action     text NOT NULL CHECK (action IN ('create','edit','move','status')),
  before     jsonb,
  after      jsonb,
  reason_enc text
);
CREATE INDEX clinic_appt_log_appt ON clinic_appt_log(appt_id, id);

-- Номер последнего изменения: открытые рабочие места узнают по нему, что расписание пора перечитать.
CREATE TABLE clinic_revs (clinic_id uuid PRIMARY KEY REFERENCES clinics(user_id) ON DELETE CASCADE, rev bigint NOT NULL DEFAULT 1);
CREATE FUNCTION clinic_bump() RETURNS trigger AS $$
DECLARE c uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.clinic_id ELSE NEW.clinic_id END;
BEGIN
  -- Медцентр могут удалять целиком вместе с его строками: тогда отмечать нечего.
  IF c IS NOT NULL AND EXISTS (SELECT 1 FROM clinics WHERE user_id = c) THEN
    INSERT INTO clinic_revs(clinic_id) VALUES (c) ON CONFLICT (clinic_id) DO UPDATE SET rev = clinic_revs.rev + 1;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER appointments_bump AFTER INSERT OR UPDATE OR DELETE ON appointments FOR EACH ROW EXECUTE FUNCTION clinic_bump();
CREATE TRIGGER clinic_shifts_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_shifts FOR EACH ROW EXECUTE FUNCTION clinic_bump();
CREATE TRIGGER clinic_absences_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_absences FOR EACH ROW EXECUTE FUNCTION clinic_bump();
CREATE TRIGGER clinic_patients_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_patients FOR EACH ROW EXECUTE FUNCTION clinic_bump();

-- Новое право «База пациентов»: у администраторов, которые и так ведут записи, оно включено.
UPDATE clinic_members SET permissions = array_append(permissions, 'patients') WHERE role = 'admin' AND 'appts.manage' = ANY(permissions) AND NOT 'patients' = ANY(permissions);
