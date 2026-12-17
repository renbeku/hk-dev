-- «Прослушано»: когда получатель впервые включил голосовое сообщение.
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS listened_at timestamptz;
