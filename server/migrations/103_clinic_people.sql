-- Персонал и расходы медцентра: люди без входа в кабинет, оклады и начисления.
-- Человек, которому платят. Сотрудник с входом и врач остаются в clinic_members и clinic_staff, строка здесь появляется у них вместе с первой ставкой.
-- plain: работает без входа (медсестра, уборщик, охрана), имя, должность и контакты ведёт сам медцентр. member_id у такого человека значит, что раньше вход был.
CREATE TABLE clinic_people (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id      uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  plain          boolean NOT NULL DEFAULT false,
  member_id      uuid REFERENCES clinic_members(id) ON DELETE SET NULL,
  doctor_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  full_name      text NOT NULL,
  position       text NOT NULL DEFAULT '',
  branch_ids     uuid[] NOT NULL DEFAULT '{}',
  department_ids uuid[] NOT NULL DEFAULT '{}',
  phone_enc      text,   -- clinic_person|<id>|phone, зашифровано HK_FILE_KEY
  email_enc      text,
  started_on     date,
  ended_on       date,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT plain OR doctor_id IS NULL)
);
CREATE INDEX clinic_people_clinic ON clinic_people(clinic_id);
CREATE UNIQUE INDEX clinic_people_member ON clinic_people(member_id) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX clinic_people_doctor ON clinic_people(clinic_id, doctor_id) WHERE doctor_id IS NOT NULL;

-- Оклад в месяц по филиалам. Новая ставка добавляется строкой, прежние остаются. Ноль значит «больше не платим в этом филиале».
CREATE TABLE clinic_rates (
  id          uuid PRIMARY KEY,
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  clinic_id   uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES clinic_people(id) ON DELETE CASCADE,
  branch_id   uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  from_day    date NOT NULL,
  currency    text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount_enc  text NOT NULL,   -- в сотых долях, зашифровано HK_FILE_KEY
  member_id   uuid,            -- кто задал; без внешнего ключа: запись остаётся после увольнения
  member_name text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clinic_rates_clinic ON clinic_rates(clinic_id);

-- Начисления и выплаты. Строку нельзя изменить или удалить, ошибку исправляет обратная запись (reverses) с причиной.
-- position и department_id: какими они были в день записи, чтобы отчёт за прошлый месяц не менялся после перевода человека.
CREATE TABLE clinic_pay (
  id            uuid PRIMARY KEY,
  seq           bigint GENERATED ALWAYS AS IDENTITY,
  clinic_id     uuid NOT NULL REFERENCES clinics(user_id) ON DELETE CASCADE,
  person_id     uuid NOT NULL REFERENCES clinic_people(id) ON DELETE CASCADE,
  branch_id     uuid NOT NULL REFERENCES clinic_branches(id) ON DELETE CASCADE,
  department_id uuid,
  position      text NOT NULL DEFAULT '',
  kind          text NOT NULL CHECK (kind IN ('accrual','bonus','deduction','payout','reversal')),
  month         date NOT NULL CHECK (extract(day FROM month) = 1),
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount_enc    text NOT NULL,
  note_enc      text,
  reverses      uuid UNIQUE REFERENCES clinic_pay(id) ON DELETE CASCADE,
  op            uuid,          -- номер нажатия: повтор запроса не создаёт вторую запись
  member_id     uuid,
  member_name   text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'reversal') = (reverses IS NOT NULL))
);
CREATE INDEX clinic_pay_clinic ON clinic_pay(clinic_id, month);
CREATE UNIQUE INDEX clinic_pay_op ON clinic_pay(clinic_id, op) WHERE op IS NOT NULL;

-- Удалить строки может только сама база вместе с медцентром, когда его аккаунт стирают.
CREATE FUNCTION clinic_pay_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM clinics WHERE user_id = OLD.clinic_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE FUNCTION clinic_pay_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER clinic_pay_no_change BEFORE UPDATE OR DELETE ON clinic_pay FOR EACH ROW EXECUTE FUNCTION clinic_pay_immutable();
CREATE TRIGGER clinic_pay_no_truncate BEFORE TRUNCATE ON clinic_pay FOR EACH STATEMENT EXECUTE FUNCTION clinic_pay_no_truncate();
CREATE TRIGGER clinic_rates_no_change BEFORE UPDATE OR DELETE ON clinic_rates FOR EACH ROW EXECUTE FUNCTION clinic_pay_immutable();
CREATE TRIGGER clinic_rates_no_truncate BEFORE TRUNCATE ON clinic_rates FOR EACH STATEMENT EXECUTE FUNCTION clinic_pay_no_truncate();

-- Последний рабочий день: по нему считается оклад за неполный месяц. Увольнение и уход врача идут разными путями, поэтому день ставит база.
ALTER TABLE clinic_members ADD COLUMN ended_on date;
CREATE FUNCTION clinic_member_ended() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.ended_on := (SELECT (now() AT TIME ZONE timezone)::date FROM clinics WHERE user_id = NEW.clinic_id);
  RETURN NEW;
END $$;
CREATE TRIGGER clinic_members_ended BEFORE UPDATE OF status ON clinic_members FOR EACH ROW WHEN (NEW.status = 'dismissed' AND OLD.status <> 'dismissed') EXECUTE FUNCTION clinic_member_ended();
CREATE FUNCTION clinic_staff_people() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE clinic_people p SET ended_on = (now() AT TIME ZONE c.timezone)::date FROM clinics c WHERE c.user_id = OLD.clinic_id AND p.clinic_id = OLD.clinic_id AND p.doctor_id = OLD.doctor_id;
    RETURN OLD;
  END IF;
  -- Врач вернулся: за время, пока его не было, оклад не начисляется.
  UPDATE clinic_people p SET started_on = (now() AT TIME ZONE c.timezone)::date, ended_on = NULL FROM clinics c WHERE c.user_id = NEW.clinic_id AND p.clinic_id = NEW.clinic_id AND p.doctor_id = NEW.doctor_id AND p.ended_on IS NOT NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER clinic_staff_people AFTER INSERT OR DELETE ON clinic_staff FOR EACH ROW EXECUTE FUNCTION clinic_staff_people();

-- Зарплаты кроме владельца видит управляющий, только в своих филиалах.
UPDATE clinic_members SET permissions = array_append(permissions, 'pay') WHERE post = 'manager' AND status <> 'dismissed' AND NOT 'pay' = ANY(permissions);
