-- HealKoin: внутренние бонусные монеты. По умолчанию выключено (platform_settings 'healkoin', правила в src/healkoin.js).

-- Журнал операций: единственный источник баланса. Только пополняется, исправление делается новой записью.
-- user_id без внешнего ключа: операции остаются и после стирания аккаунта.
CREATE TABLE healkoin_ledger (
  id         bigserial PRIMARY KEY,
  op_id      text NOT NULL UNIQUE,                 -- номер операции: одна и та же операция второй раз не запишется
  user_id    uuid NOT NULL,
  amount     integer NOT NULL CHECK (amount <> 0 AND abs(amount) <= 100000),
  kind       text NOT NULL CHECK (kind IN ('inviter','invitee','adjust')),
  reason     text,
  actor_id   uuid,                                 -- кто исправил; у начислений платформы пусто
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'adjust' OR (actor_id IS NOT NULL AND length(btrim(reason)) >= 3))
);
CREATE INDEX healkoin_ledger_user ON healkoin_ledger(user_id, id DESC);

-- Операции одного человека идут по очереди, баланс не бывает меньше нуля.
CREATE FUNCTION healkoin_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('healkoin:' || NEW.user_id, 0));
  IF NEW.amount < 0 AND (SELECT coalesce(sum(amount), 0) FROM healkoin_ledger WHERE user_id = NEW.user_id) + NEW.amount < 0 THEN
    RAISE EXCEPTION 'healkoin balance below zero' USING ERRCODE = 'HK001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER healkoin_ledger_check BEFORE INSERT ON healkoin_ledger FOR EACH ROW EXECUTE FUNCTION healkoin_check();

CREATE FUNCTION healkoin_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'healkoin_ledger is append-only'; END $$;
CREATE TRIGGER healkoin_no_change BEFORE UPDATE OR DELETE ON healkoin_ledger FOR EACH ROW EXECUTE FUNCTION healkoin_immutable();
CREATE TRIGGER healkoin_no_truncate BEFORE TRUNCATE ON healkoin_ledger FOR EACH STATEMENT EXECUTE FUNCTION healkoin_immutable();

-- Код приглашения человека.
CREATE TABLE healkoin_codes (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Регистрация по приглашению. Суммы и срок проверки запоминаются в момент регистрации: новые правила прежних не меняют.
CREATE TABLE healkoin_invites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inviter_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  invitee_id     uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  inviter_amount integer NOT NULL CHECK (inviter_amount >= 0),
  invitee_amount integer NOT NULL CHECK (invitee_amount >= 0),
  status         text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','paid','rejected','over_limit')),
  due_at         timestamptz NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  decided_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  reason         text
);
CREATE INDEX healkoin_invites_inviter ON healkoin_invites(inviter_id, created_at DESC);
CREATE INDEX healkoin_invites_due ON healkoin_invites(due_at) WHERE status = 'waiting';
