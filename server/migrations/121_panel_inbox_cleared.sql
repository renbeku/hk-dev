-- «Очистить» в «Уведомлениях» панели владельца: какие заявки он уже убрал с глаз. Сами заявки остаются в своих разделах.
-- ids: короткие отметки заявок (см. inboxItems). Отметки решённых заявок стираются сами, поэтому повторная заявка снова видна.
CREATE TABLE panel_inbox_cleared (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ids text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
