-- Переписка пациентов между собой по нику. Первое сообщение — запрос: пока получатель его не принял,
-- отправитель может прислать одно текстовое сообщение, а имена скрыты (видны ник и фото).
ALTER TABLE chats ADD COLUMN kind text NOT NULL DEFAULT 'care' CHECK (kind IN ('care','peer'));
ALTER TABLE chats ADD COLUMN accepted_at timestamptz;
ALTER TABLE chats ADD COLUMN declined_at timestamptz;

-- Блокировка: заблокированный не найдёт по нику, не начнёт переписку, не напишет и не позвонит.
CREATE TABLE user_blocks (
  blocker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_blocked ON user_blocks(blocked_id);

-- Кто может написать мне по нику: all — все пациенты, none — никто (пишут только врачи и медцентры).
ALTER TABLE users ADD COLUMN dm_policy text NOT NULL DEFAULT 'all' CHECK (dm_policy IN ('all','none'));

ALTER TABLE complaints DROP CONSTRAINT complaints_target_type_check;
ALTER TABLE complaints ADD CONSTRAINT complaints_target_type_check CHECK (target_type IN ('review','profile','message','content','product','user'));
