-- Push-уведомления панели: телефон суперадмина или админа, на котором установлена панель.
-- Отдельно от подписок приложения: уведомления панели не приходят в приложение пациента или врача, и наоборот.
CREATE TABLE panel_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
  p256dh text NOT NULL CHECK (length(p256dh) <= 200),
  auth text NOT NULL CHECK (length(auth) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);
CREATE INDEX panel_push_subscriptions_user ON panel_push_subscriptions(user_id);
