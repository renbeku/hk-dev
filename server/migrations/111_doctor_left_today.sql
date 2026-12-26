-- Врач ушёл из медцентра: его сегодняшние смены тоже заканчиваются, иначе кабинет до вечера числился бы занятым.
-- Начатая смена заканчивается сейчас, не начатая убирается. Сегодня и сейчас по поясу филиала. Прошлые смены остаются.
CREATE OR REPLACE FUNCTION clinic_doctor_left() RETURNS trigger AS $$
BEGIN
  DELETE FROM clinic_shifts s USING clinic_branches b, clinics c, LATERAL (SELECT now() AT TIME ZONE coalesce(b.timezone, c.timezone) AS t) n
   WHERE s.clinic_id = OLD.clinic_id AND s.doctor_id = OLD.doctor_id AND b.id = s.branch_id AND c.user_id = s.clinic_id
     AND (s.day > n.t::date OR (s.day = n.t::date AND s.from_min + 5 > extract(epoch FROM n.t::time) / 60));
  UPDATE clinic_shifts s SET to_min = floor(extract(epoch FROM n.t::time) / 60), updated_at = now()
    FROM clinic_branches b, clinics c, LATERAL (SELECT now() AT TIME ZONE coalesce(b.timezone, c.timezone) AS t) n
   WHERE s.clinic_id = OLD.clinic_id AND s.doctor_id = OLD.doctor_id AND b.id = s.branch_id AND c.user_id = s.clinic_id
     AND s.day = n.t::date AND s.to_min > extract(epoch FROM n.t::time) / 60;
  DELETE FROM clinic_absences WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id AND from_day > current_date;
  UPDATE clinic_members SET doctor_id = NULL WHERE clinic_id = OLD.clinic_id AND doctor_id = OLD.doctor_id;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
