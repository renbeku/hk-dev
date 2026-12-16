-- График врача или медцентра и запись пациентов на приём.
-- Правила (длина приёма, часы по дням недели, перерывы, на сколько дней вперёд открыта запись, за сколько часов до приёма
-- можно записаться, предел записей в день) — в rules. Особые дни (выходной или другие часы) — doctor_schedule_days.
-- Закрытые врачом окна — doctor_slot_blocks. Одно время у врача занимает только одна действующая запись.
CREATE TABLE doctor_schedules (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  rules      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE doctor_schedule_days (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     date NOT NULL,
  off     boolean NOT NULL DEFAULT true,
  ranges  jsonb,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE doctor_slot_blocks (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, starts_at)
);
-- Записи — в той же таблице appointments, что видит панель («Записи»): запись из приложения сразу подтверждена (confirmed).
ALTER TABLE appointments ADD COLUMN minutes int NOT NULL DEFAULT 30 CHECK (minutes BETWEEN 5 AND 240);
ALTER TABLE appointments ADD COLUMN cancelled_by uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX appointments_doctor_time ON appointments(doctor_id, starts_at);
CREATE INDEX appointments_patient ON appointments(patient_id, starts_at);
