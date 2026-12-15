-- Удаление аккаунта владельцем.
-- «Удалить»: аккаунт сразу перестаёт работать (status = 'deleted'), через 30 дней сервер стирает его полностью.
--   До этого срока владелец может восстановить аккаунт (status возвращается к прежнему).
-- «Удалить безвозвратно»: аккаунт и все его данные стираются сразу. В журнале действий остаётся только запись об удалении.
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('invited','active','suspended','revoked','deleted'));
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE users ADD COLUMN purge_at timestamptz;
ALTER TABLE users ADD COLUMN status_before_delete text;
CREATE INDEX users_purge_at ON users(purge_at) WHERE purge_at IS NOT NULL;

-- Звонки от имени HealKap: владелец звонит пользователю из панели.
-- Сервер только передаёт описание соединения (SDP); сам голос и видео идут напрямую между устройствами и не записываются.
CREATE TABLE hk_calls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  video       boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing','active','ended')),
  offer       text NOT NULL CHECK (length(offer) <= 20000),
  answer      text CHECK (length(answer) <= 20000),
  end_reason  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at    timestamptz
);
CREATE INDEX hk_calls_user ON hk_calls(user_id, created_at DESC);
