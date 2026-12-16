-- «В сети»: когда пользователь последний раз обращался к приложению.
ALTER TABLE users ADD COLUMN last_seen_at timestamptz;
-- «Доставлено»: сообщение попало на устройство получателя (пришло уведомление или он открыл приложение).
ALTER TABLE chat_messages ADD COLUMN delivered_at timestamptz;
UPDATE chat_messages SET delivered_at = read_at WHERE read_at IS NOT NULL;
CREATE INDEX chat_messages_undelivered ON chat_messages(chat_id, sender_id) WHERE delivered_at IS NULL;
