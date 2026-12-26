-- Обычные часы врача в филиале: дни недели, время и кабинет. По ним сами ставятся смены на 90 дней вперёд (server/src/clinic-hours.js).
CREATE TABLE clinic_doctor_hours (
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  doctor_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id   uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  week        jsonb NOT NULL,                                          -- { "1": [{ from, to, room }], … } в минутах от полуночи
  slot        int NOT NULL CHECK (slot BETWEEN 5 AND 120),             -- длительность приёма
  notice      int NOT NULL CHECK (notice BETWEEN 0 AND 72),            -- за сколько часов закрывается запись
  horizon     int NOT NULL CHECK (horizon BETWEEN 1 AND 90),           -- на сколько дней вперёд она открыта
  max_per_day int NOT NULL DEFAULT 0 CHECK (max_per_day BETWEEN 0 AND 100),
  made_till   date,                                                    -- по какой день смены уже поставлены
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, doctor_id, branch_id),
  -- Врач ушёл из медцентра: его обычных часов больше нет.
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES clinic_staff(clinic_id, doctor_id) ON DELETE CASCADE
);
CREATE INDEX clinic_doctor_hours_till ON clinic_doctor_hours(made_till);
CREATE TRIGGER clinic_doctor_hours_bump AFTER INSERT OR DELETE ON clinic_doctor_hours FOR EACH ROW EXECUTE FUNCTION clinic_bump();

-- День, часы которого поменяли отдельно. Обычные часы его не трогают, пока день не вернут («Как обычно»).
CREATE TABLE clinic_doctor_days (
  clinic_id uuid NOT NULL,
  doctor_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  day       date NOT NULL,
  PRIMARY KEY (clinic_id, doctor_id, branch_id, day),
  FOREIGN KEY (clinic_id, doctor_id) REFERENCES clinic_staff(clinic_id, doctor_id) ON DELETE CASCADE
);
-- auto: смена поставлена по обычным часам. Прежние смены ставили руками, они остаются как есть.
ALTER TABLE clinic_shifts ADD COLUMN auto boolean NOT NULL DEFAULT false;

-- Врач больше не закрывает время сам. Прежде закрытое действовать перестаёт, поэтому медцентр видит его в «Просьбах врачей» и решает.
INSERT INTO clinic_asks(clinic_id, branch_id, doctor_id, kind, day)
  SELECT DISTINCT s.clinic_id, s.branch_id, s.doctor_id, 'day', s.day FROM clinic_shifts s
    JOIN doctor_schedule_days d ON d.user_id = s.doctor_id AND d.day = s.day AND d.off WHERE s.day >= current_date ON CONFLICT DO NOTHING;
INSERT INTO clinic_asks(clinic_id, branch_id, doctor_id, kind, at, day)
  SELECT s.clinic_id, s.branch_id, s.doctor_id, 'window', x.starts_at, s.day FROM clinic_shifts s
    JOIN clinic_branches b ON b.id = s.branch_id JOIN clinics c ON c.user_id = s.clinic_id JOIN doctor_slot_blocks x ON x.user_id = s.doctor_id
      AND x.starts_at >= (s.day + make_interval(mins => s.from_min)) AT TIME ZONE coalesce(b.timezone, c.timezone)
      AND x.starts_at <  (s.day + make_interval(mins => s.to_min)) AT TIME ZONE coalesce(b.timezone, c.timezone)
   WHERE x.starts_at > now() ON CONFLICT DO NOTHING;
