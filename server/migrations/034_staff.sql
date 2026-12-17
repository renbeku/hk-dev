-- Главный админ, названия должностей, зарплаты и бухгалтерия персонала, общий чат команды.
-- Главный админ (head) руководит всеми обычными админами и модераторами: приглашает, блокирует, меняет роли,
-- даёт названия, ведёт зарплаты и штрафы. Главных админов назначает, блокирует и удаляет только супер админ.
ALTER TABLE admin_profiles ADD COLUMN IF NOT EXISTS head boolean NOT NULL DEFAULT false;
ALTER TABLE admin_profiles ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '' CHECK (length(title) <= 60);
ALTER TABLE admin_profiles ADD COLUMN IF NOT EXISTS salary_minor bigint NOT NULL DEFAULT 0 CHECK (salary_minor BETWEEN 0 AND 100000000000);
ALTER TABLE admin_profiles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Бухгалтерия: каждая строка — начисление (+) или удержание (−). Баланс сотрудника — сумма неотменённых строк.
-- salary — оклад за месяц (не больше одного на месяц), bonus — премия, fine — штраф, payout — выплата.
CREATE TABLE IF NOT EXISTS staff_ledger (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('salary','bonus','fine','payout')),
  amount_minor  bigint NOT NULL CHECK (amount_minor <> 0 AND abs(amount_minor) <= 100000000000),
  period        date,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((kind IN ('salary','bonus')) = (amount_minor > 0))
);
CREATE INDEX IF NOT EXISTS staff_ledger_user ON staff_ledger(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS staff_salary_once ON staff_ledger(user_id, period) WHERE kind = 'salary' AND cancelled_at IS NULL;

-- Общий чат админов (супер админ в нём не участвует). Включает и выключает супер админ: platform_settings 'staff_chat'.
CREATE TABLE IF NOT EXISTS staff_chat (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- Запрет писать в чат: навсегда (until IS NULL) или до времени.
CREATE TABLE IF NOT EXISTS staff_chat_bans (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  until       timestamptz,
  reason      text NOT NULL DEFAULT '',
  by_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
