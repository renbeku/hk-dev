-- Лист ожидания медцентра: пациент ждёт подходящее время. Свободное место ищет сервер по сменам врачей (routes/clinic-waits.js).
CREATE TABLE clinic_waits (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id         uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  clinic_patient_id uuid NOT NULL REFERENCES clinic_patients(id) ON DELETE CASCADE,
  doctor_id         uuid REFERENCES users(id) ON DELETE CASCADE,             -- пусто: любой врач
  branch_id         uuid REFERENCES clinic_branches(id) ON DELETE CASCADE,   -- пусто: любой филиал
  service           text NOT NULL DEFAULT '',
  minutes           int NOT NULL CHECK (minutes BETWEEN 5 AND 240),
  from_day          date NOT NULL,
  till_day          date NOT NULL,
  from_min          int NOT NULL DEFAULT 0 CHECK (from_min >= 0),            -- в какие часы удобно, минуты от начала дня
  to_min            int NOT NULL DEFAULT 1440 CHECK (to_min <= 1440),
  status            text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','booked','removed')),
  offer_at          timestamptz,                                             -- ближайшее свободное время
  offer_doctor      uuid REFERENCES users(id) ON DELETE SET NULL,
  offer_branch      uuid REFERENCES clinic_branches(id) ON DELETE SET NULL,
  notified_at       timestamptz,                                             -- когда пациенту и медцентру сообщили
  member_id         uuid REFERENCES clinic_members(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (from_day <= till_day), CHECK (from_min < to_min)
);
CREATE INDEX clinic_waits_open ON clinic_waits(clinic_id, created_at) WHERE status = 'waiting';
CREATE INDEX clinic_waits_patient ON clinic_waits(clinic_patient_id);
CREATE TRIGGER clinic_waits_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_waits FOR EACH ROW EXECUTE FUNCTION clinic_bump();
