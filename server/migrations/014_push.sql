-- Push-уведомления приложения: подписки устройств (Web Push). Одна строка — одно устройство (браузер или иконка на экране «Домой»).
-- endpoint — адрес службы уведомлений (Apple, Google, Mozilla), p256dh и auth — открытые ключи устройства для шифрования сообщения.
CREATE TABLE push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
  p256dh text NOT NULL CHECK (length(p256dh) <= 200),
  auth text NOT NULL CHECK (length(auth) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);
