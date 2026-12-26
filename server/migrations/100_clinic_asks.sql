-- Просьбы врача к администратору филиала: перенести запись, и сообщения о том, что врач закрыл окно или день.
-- Время в медцентре задают смены, поэтому запись переносит администратор, а врач только предлагает.
CREATE TABLE clinic_asks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  branch_id  uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  doctor_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('move','window','day')),
  appt_id    uuid REFERENCES appointments(id) ON DELETE CASCADE,   -- какую запись перенести
  at         timestamptz,                                          -- на какое время или какое окно закрыто
  day        date NOT NULL,                                        -- день этого времени в поясе филиала
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at    timestamptz,
  CHECK ((kind = 'move') = (appt_id IS NOT NULL)),
  CHECK ((kind = 'day') = (at IS NULL))
);
CREATE INDEX clinic_asks_open ON clinic_asks(clinic_id, day) WHERE done_at IS NULL;
CREATE UNIQUE INDEX clinic_asks_move ON clinic_asks(appt_id) WHERE done_at IS NULL AND kind = 'move';
CREATE UNIQUE INDEX clinic_asks_window ON clinic_asks(doctor_id, branch_id, at) WHERE done_at IS NULL AND kind = 'window';
CREATE UNIQUE INDEX clinic_asks_day ON clinic_asks(doctor_id, branch_id, day) WHERE done_at IS NULL AND kind = 'day';
CREATE TRIGGER clinic_asks_bump AFTER INSERT OR UPDATE OR DELETE ON clinic_asks FOR EACH ROW EXECUTE FUNCTION clinic_bump();

-- Запись перенесли, отменили или передали другому врачу: просьба выполнена или больше не нужна, кто бы это ни сделал.
CREATE FUNCTION clinic_ask_done() RETURNS trigger AS $$
BEGIN
  UPDATE clinic_asks SET done_at = now() WHERE appt_id = NEW.id AND done_at IS NULL;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER appointments_ask_done AFTER UPDATE ON appointments FOR EACH ROW
  WHEN (OLD.starts_at IS DISTINCT FROM NEW.starts_at OR OLD.doctor_id IS DISTINCT FROM NEW.doctor_id OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('cancelled','done','no_show','arrived','started')))
  EXECUTE FUNCTION clinic_ask_done();
-- В истории записи видно просьбу врача и отказ.
ALTER TABLE clinic_appt_log DROP CONSTRAINT clinic_appt_log_action_check;
ALTER TABLE clinic_appt_log ADD CONSTRAINT clinic_appt_log_action_check CHECK (action IN ('create','edit','move','status','ask','ask_no'));
