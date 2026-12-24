-- Подписка, которую врач и медцентр выбирают сами: бесплатный пробный период и цены по срокам. Приёма оплаты здесь нет.
-- Окончание пробного периода это отложенная запись «free» в subscriptions, поэтому действующий тариф всюду считается как раньше.
ALTER TABLE subscriptions ADD COLUMN source text NOT NULL DEFAULT 'panel' CHECK (source IN ('panel', 'trial', 'trial_end'));

-- Один пробный период на аккаунт.
CREATE TABLE subscription_trials (
  user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  started_at   timestamptz NOT NULL DEFAULT now(),
  ends_at      timestamptz NOT NULL,
  reminded_at  timestamptz,
  closed_at    timestamptz          -- об окончании сообщили, или период закончили раньше
);
CREATE INDEX subscription_trials_open ON subscription_trials(ends_at) WHERE closed_at IS NULL;

CREATE TABLE plan_prices (
  plan_id  text NOT NULL REFERENCES plans(id),
  months   int NOT NULL CHECK (months IN (1, 3, 6, 12)),
  amount   numeric(11,2) NOT NULL CHECK (amount > 0 AND amount <= 100000000),   -- сотые только у доллара и евро
  PRIMARY KEY (plan_id, months)
);
-- Валюта не выбрана: пока владелец не укажет её и цены в панели, приложение цен не показывает.
INSERT INTO platform_settings(key, value) VALUES ('self_subscription', '{"trialOn":true,"trialDays":3,"currency":null}');
