-- Какие push пользователь приложения отключил у себя (шестерёнка в «Уведомлениях» приложения). По умолчанию включено всё.
-- Записи на приём, заказы, безопасность аккаунта и важные сообщения HealKap отключить нельзя — их ключей здесь не бывает.
CREATE TABLE user_push_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  off text[] NOT NULL DEFAULT '{}' CHECK (cardinality(off) <= 20),
  updated_at timestamptz NOT NULL DEFAULT now()
);
