-- Врача стёрли навсегда, а приёмы и прошлые смены остаются в учёте медцентра: вместо аккаунта у них строка здесь.
-- Имя и специальность такие, какими были в день стирания. Номер новый, с прежним аккаунтом он не связан.
CREATE TABLE clinic_ex_doctors (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  name       text NOT NULL,
  specialty  text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_ex_doctors_clinic ON clinic_ex_doctors(clinic_id);

-- У записи и смены всегда есть врач: действующий или стёртый. Без медцентра запись стёртого врача не хранится.
ALTER TABLE appointments ALTER COLUMN doctor_id DROP NOT NULL,
  ADD COLUMN ex_doctor_id uuid REFERENCES clinic_ex_doctors(id) ON DELETE CASCADE,
  ADD CONSTRAINT appointments_doctor CHECK (num_nonnulls(doctor_id, ex_doctor_id) = 1 AND (ex_doctor_id IS NULL OR clinic_id IS NOT NULL));
CREATE INDEX appointments_ex_doctor ON appointments(ex_doctor_id) WHERE ex_doctor_id IS NOT NULL;
ALTER TABLE clinic_shifts ALTER COLUMN doctor_id DROP NOT NULL,
  ADD COLUMN ex_doctor_id uuid REFERENCES clinic_ex_doctors(id) ON DELETE CASCADE,
  ADD CONSTRAINT clinic_shifts_who CHECK (num_nonnulls(doctor_id, ex_doctor_id) = 1);
CREATE INDEX clinic_shifts_ex_doctor ON clinic_shifts(ex_doctor_id) WHERE ex_doctor_id IS NOT NULL;
