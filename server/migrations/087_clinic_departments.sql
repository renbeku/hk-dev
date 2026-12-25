-- Кабинет медцентра: отделения, должности и граница доступа сотрудника. Нынешним сотрудникам права не меняются.
CREATE TABLE clinic_departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  name        text NOT NULL,
  head_id     uuid REFERENCES clinic_members(id) ON DELETE SET NULL,   -- заведующий: у отделения один, но он может вести несколько
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clinic_departments_name ON clinic_departments(clinic_id, lower(name)) WHERE archived_at IS NULL;

-- В одном медцентре у врача одно отделение.
ALTER TABLE clinic_staff ADD COLUMN department_id uuid REFERENCES clinic_departments(id) ON DELETE SET NULL;

-- reach: чьи записи видит сотрудник. clinic: все; departments: врачей своих отделений; own: только свои как врача.
-- Пустой список отделений и отсутствие связи с врачом значат «никого», а не «всех».
ALTER TABLE clinic_members
  ADD COLUMN post           text CHECK (post IN ('chief','head','admin','reception','nurse','doctor','other')),   -- у владельца пусто
  ADD COLUMN reach          text NOT NULL DEFAULT 'clinic' CHECK (reach IN ('clinic','departments','own')),
  ADD COLUMN department_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN doctor_id      uuid REFERENCES users(id) ON DELETE SET NULL;
UPDATE clinic_members SET post = CASE role WHEN 'admin' THEN 'admin' ELSE 'other' END WHERE role <> 'owner';
-- Прежнее название набора прав становится названием должности, если своего у человека нет.
UPDATE clinic_members m SET position = left(r.name, 80) FROM clinic_roles r WHERE r.id = m.role_id AND m.role = 'custom' AND m.position = '';

-- О каком враче строка истории: заведующий видит историю только своих врачей. У прежних строк врача нет, их видят те, у кого нет границы.
ALTER TABLE clinic_audit ADD COLUMN doctor_id uuid;
CREATE INDEX clinic_audit_doctor ON clinic_audit(clinic_id, doctor_id, id DESC) WHERE doctor_id IS NOT NULL;
-- Кто добавил пациента: сотрудник с границей видит его ещё до первой записи.
ALTER TABLE clinic_patients ADD COLUMN member_id uuid REFERENCES clinic_members(id) ON DELETE SET NULL;

-- Врач ушёл из медцентра: вместе со сменами снимается связь с его входом в кабинет.
CREATE OR REPLACE FUNCTION clinic_doctor_left() RETURNS trigger AS $$
BEGIN
  DELETE FROM clinic_shifts WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id AND day > current_date;
  DELETE FROM clinic_absences WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id AND from_day > current_date;
  UPDATE clinic_members SET doctor_id = NULL WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
