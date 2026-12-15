-- Звонки между людьми в приложении (пациент ↔ врач/медцентр) в рамках их переписки.
-- Сервер хранит только описание соединения и состояние; голос и видео идут напрямую между устройствами (WebRTC).
CREATE TABLE chat_calls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id     uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  caller_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video       boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ringing' CHECK (status IN ('ringing','active','ended')),
  offer       text NOT NULL CHECK (length(offer) <= 20000),
  answer      text CHECK (length(answer) <= 20000),
  end_reason  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at    timestamptz,
  caller_seen timestamptz NOT NULL DEFAULT now(), -- участники во время звонка спрашивают его состояние раз в пару секунд;
  callee_seen timestamptz NOT NULL DEFAULT now()  -- если кто-то пропал (закрыл приложение, нет сети), звонок завершается
);
CREATE INDEX chat_calls_callee ON chat_calls(callee_id, status);
CREATE INDEX chat_calls_caller ON chat_calls(caller_id, status);

-- Итог звонка появляется в переписке отдельным сообщением.
ALTER TABLE chat_messages DROP CONSTRAINT chat_messages_type_check;
ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_type_check CHECK (type IN ('text','photo','video','voice','doc','geo','call'));
ALTER TABLE chat_messages ADD COLUMN call jsonb;
