-- Напоминание о приёме: отметка о нём ставится после отправки, а сбой почты повторяется до начала приёма.
ALTER TABLE appointments ADD COLUMN remind_tries smallint NOT NULL DEFAULT 0;
ALTER TABLE appointments ADD COLUMN remind_next_at timestamptz;
