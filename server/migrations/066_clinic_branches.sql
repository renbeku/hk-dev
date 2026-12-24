-- Кабинет медцентра, этап 2, часть 1: филиалы, кабинеты, смены врачей и их отсутствия.
-- Смена хранится днём и минутами по местному времени филиала: при смене часового пояса часы работы не «уезжают».
CREATE TABLE clinic_branches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  number      bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  main        boolean NOT NULL DEFAULT false,      -- у основного филиала адрес, телефон, почта и пояс берутся из данных медцентра (profiles, users, clinics)
  name        text NOT NULL,
  address     text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  timezone    text,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (main OR timezone IS NOT NULL),
  CHECK (NOT main OR archived_at IS NULL)
);
CREATE UNIQUE INDEX clinic_branches_main ON clinic_branches(clinic_id) WHERE main;
CREATE UNIQUE INDEX clinic_branches_name ON clinic_branches(clinic_id, lower(name)) WHERE archived_at IS NULL;

-- Основной филиал есть у каждого медцентра, подключённого к кабинету.
INSERT INTO clinic_branches(clinic_id, main, name) SELECT user_id, true, 'Основной филиал' FROM clinics;
CREATE FUNCTION clinic_main_branch() RETURNS trigger AS $$
BEGIN INSERT INTO clinic_branches(clinic_id, main, name) VALUES (NEW.user_id, true, 'Основной филиал'); RETURN NULL; END $$ LANGUAGE plpgsql;
CREATE TRIGGER clinics_main_branch AFTER INSERT ON clinics FOR EACH ROW EXECUTE FUNCTION clinic_main_branch();

CREATE TABLE clinic_rooms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id   uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  name        text NOT NULL,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX clinic_rooms_name ON clinic_rooms(branch_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE clinic_shifts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  doctor_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id  uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  room_id    uuid REFERENCES clinic_rooms(id) ON DELETE SET NULL,
  day        date NOT NULL,
  from_min   int NOT NULL CHECK (from_min BETWEEN 0 AND 1435),
  to_min     int NOT NULL CHECK (to_min BETWEEN 5 AND 1440),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_min < to_min)
);
CREATE INDEX clinic_shifts_day ON clinic_shifts(clinic_id, day);
CREATE INDEX clinic_shifts_doctor ON clinic_shifts(doctor_id, day);

CREATE TABLE clinic_absences (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  doctor_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('off','vacation','sick')),
  from_day   date NOT NULL,
  to_day     date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_day <= to_day AND to_day - from_day <= 366)
);
CREATE INDEX clinic_absences_doctor ON clinic_absences(clinic_id, doctor_id, to_day);

-- Филиалы сотрудника. Пустой список: доступны все.
ALTER TABLE clinic_members ADD COLUMN branch_ids uuid[] NOT NULL DEFAULT '{}';

-- Врач больше не работает в медцентре (кто бы ни разорвал связь): будущие смены и отсутствия убираются, прошлые остаются.
CREATE FUNCTION clinic_doctor_left() RETURNS trigger AS $$
BEGIN
  DELETE FROM clinic_shifts WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id AND day > current_date;
  DELETE FROM clinic_absences WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id AND from_day > current_date;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER clinic_staff_left AFTER DELETE ON clinic_staff FOR EACH ROW EXECUTE FUNCTION clinic_doctor_left();
