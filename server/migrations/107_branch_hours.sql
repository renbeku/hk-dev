-- Свои часы работы у каждого филиала. У основного филиала они остаются там же, где график медцентра
-- (doctor_schedules и doctor_schedule_days): второй копии нет. Здесь только остальные филиалы.
CREATE TABLE clinic_branch_hours (
  branch_id  uuid PRIMARY KEY REFERENCES clinic_branches(id) ON DELETE CASCADE,
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  week       jsonb NOT NULL,          -- { "1": [["09:00","18:00"]], ... }
  breaks     jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE clinic_branch_days (
  branch_id uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  day       date NOT NULL,
  off       boolean NOT NULL,
  ranges    jsonb,
  PRIMARY KEY (branch_id, day)
);
CREATE TRIGGER clinic_branch_hours_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_branch_hours FOR EACH ROW EXECUTE FUNCTION clinic_bump();
CREATE TRIGGER clinic_branch_days_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_branch_days FOR EACH ROW EXECUTE FUNCTION clinic_bump();

-- До этого обновления один график действовал во всех филиалах: копируем его, чтобы ничего не изменилось.
-- Если медцентр график не сохранял, действовали обычные часы (DEFAULT_RULES в server/src/booking.js).
INSERT INTO clinic_branch_hours(branch_id, clinic_id, week, breaks)
SELECT b.id, b.clinic_id, coalesce(s.rules->'week', '{"0":[],"1":[["09:00","18:00"]],"2":[["09:00","18:00"]],"3":[["09:00","18:00"]],"4":[["09:00","18:00"]],"5":[["09:00","18:00"]],"6":[]}'::jsonb),
       CASE WHEN s.user_id IS NULL THEN '[["13:00","14:00"]]'::jsonb ELSE coalesce(s.rules->'breaks', '[]'::jsonb) END
  FROM clinic_branches b LEFT JOIN doctor_schedules s ON s.user_id = b.clinic_id WHERE NOT b.main;
INSERT INTO clinic_branch_days(branch_id, clinic_id, day, off, ranges)
SELECT b.id, b.clinic_id, d.day, d.off, d.ranges FROM clinic_branches b JOIN doctor_schedule_days d ON d.user_id = b.clinic_id WHERE NOT b.main;
