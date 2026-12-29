-- Результаты анализов: файл шифрует компьютер лаборатории (HKS), сервер хранит шифр, подпись и открытые ключи. Включает супер админ, по умолчанию выключено.
-- Список действующих ключей результатов лаборатории. st подписан ключом HKS лаборатории, проверяет его приложение пациента.
-- Связи с аккаунтом лаборатории нет намеренно: её могут стереть, а файлы у пациента останутся и подпись по прежнему нужно проверить.
CREATE TABLE lab_result_keys (
  lab_id     uuid PRIMARY KEY,
  n          int   NOT NULL,
  st         jsonb NOT NULL,
  chain      jsonb,                -- аккаунт лаборатории стёрли: подписанные смены её ключа HKS, чтобы пациент мог их проверить
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Ключ результатов, упакованный для компьютеров сотрудников (ключи компьютеров общие с чатом сотрудников, миграция 130).
CREATE TABLE lab_result_wraps (
  lab_id  uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  n       int  NOT NULL,
  key_id  uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  by_key  uuid NOT NULL REFERENCES clinic_chat_devices(id) ON DELETE CASCADE,
  wrap    text NOT NULL,
  sig     text NOT NULL,
  PRIMARY KEY (lab_id, n, key_id)
);
CREATE INDEX lab_result_wraps_key ON lab_result_wraps(key_id);

CREATE TABLE lab_results (
  id         uuid PRIMARY KEY,   -- номер придумывает компьютер лаборатории: он входит в подпись
  lab_id     uuid NOT NULL,
  lab_name   text NOT NULL,
  patient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  appt_id    uuid NOT NULL,
  branch_id  uuid,
  tests      jsonb NOT NULL,     -- [[номер анализа, название]], порядок важен для подписи
  v          int  NOT NULL DEFAULT 1,
  prev       uuid REFERENCES lab_results(id) ON DELETE SET NULL,
  n          int  NOT NULL,
  at         timestamptz NOT NULL,
  env        text,
  hash       text NOT NULL,
  sig        text NOT NULL,
  lk         text,               -- ключ файла для лаборатории, через 12 месяцев стирается
  ln         int,
  size       int  NOT NULL,
  data       bytea,
  member_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  opened_at  timestamptz,
  hidden_at  timestamptz,        -- пациент удалил у себя
  stop       jsonb,              -- отзыв: { reason, n, at, sig }
  UNIQUE (prev)
);
ALTER TABLE lab_results ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE INDEX lab_results_patient ON lab_results(patient_id, created_at DESC);
CREATE INDEX lab_results_appt ON lab_results(appt_id);
CREATE INDEX lab_results_lab ON lab_results(lab_id, created_at) WHERE lk IS NOT NULL;

-- Пациент разрешил лаборатории присылать результаты в HealKap.
CREATE TABLE lab_result_consents (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lab_id     uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  version    text NOT NULL,
  lang       text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX lab_result_consents_active ON lab_result_consents(user_id, lab_id) WHERE revoked_at IS NULL;
CREATE INDEX lab_result_consents_lab ON lab_result_consents(lab_id);
