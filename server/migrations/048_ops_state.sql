-- Служебное состояние сервера для push владельцу: «пульс» сервера раз в минуту.
-- По нему после запуска видно, был ли сервер остановлен штатно или упал, и сколько он не работал.
CREATE TABLE ops_state (
  key text PRIMARY KEY CHECK (length(key) <= 40),
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Какие push панели человек отключил у себя (шестерёнка в «Уведомлениях» панели). По умолчанию включено всё.
CREATE TABLE panel_push_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  off text[] NOT NULL DEFAULT '{}' CHECK (cardinality(off) <= 40),
  updated_at timestamptz NOT NULL DEFAULT now()
);
