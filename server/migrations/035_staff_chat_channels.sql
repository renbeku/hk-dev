-- Чаты персонала: team — общий чат команды (все админы и супер админ), heads — супер админ и главные админы.
ALTER TABLE staff_chat ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'team' CHECK (channel IN ('team','heads'));
CREATE INDEX IF NOT EXISTS staff_chat_channel ON staff_chat(channel, id);
