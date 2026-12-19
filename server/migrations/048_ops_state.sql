-- Служебное состояние сервера для push владельцу: «пульс» сервера раз в минуту.
-- По нему после запуска видно, был ли сервер остановлен штатно или упал, и сколько он не работал.
CREATE TABLE ops_state (
  key text PRIMARY KEY CHECK (length(key) <= 40),
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
