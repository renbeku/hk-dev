-- Валюта маркетплейса и зарплат персонала. Раньше её не хранили, все суммы были в рублях: действующие строки получают RUB.
-- Валюту новых товаров и окладов выбирает супер админ (platform_settings 'currency', без настройки USD). Перевод действующих цен: routes/currency.js.
ALTER TABLE products ADD COLUMN currency text NOT NULL DEFAULT 'RUB' CHECK (currency IN ('RUB','AMD','USD','EUR'));
ALTER TABLE products ALTER COLUMN price TYPE numeric(12,2), ALTER COLUMN old_price TYPE numeric(12,2);
ALTER TABLE products DROP CONSTRAINT products_price_check;
ALTER TABLE products ADD CONSTRAINT products_price_check CHECK (price > 0 AND price <= 100000000);
UPDATE products SET draft = draft || '{"currency":"RUB"}' WHERE draft IS NOT NULL;
ALTER TABLE orders ADD COLUMN currency text NOT NULL DEFAULT 'RUB' CHECK (currency IN ('RUB','AMD','USD','EUR'));
ALTER TABLE orders ALTER COLUMN total TYPE numeric(14,2);
ALTER TABLE market_saved ALTER COLUMN price TYPE numeric(12,2);
ALTER TABLE market_saved ADD COLUMN currency text;
UPDATE market_saved SET currency = 'RUB' WHERE price IS NOT NULL;
ALTER TABLE admin_profiles ADD COLUMN salary_currency text NOT NULL DEFAULT 'RUB' CHECK (salary_currency IN ('RUB','AMD','USD','EUR'));
ALTER TABLE staff_ledger ADD COLUMN currency text NOT NULL DEFAULT 'RUB' CHECK (currency IN ('RUB','AMD','USD','EUR'));

-- Каждая смена валюты: курс и прежние цены, чтобы перевод можно было отменить.
CREATE TABLE currency_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_code   text NOT NULL,
  to_code     text NOT NULL,
  rates       jsonb NOT NULL,          -- {"RUB": 78.5}: сколько прежней валюты в единице новой
  items       integer NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  reverted_at timestamptz
);
CREATE TABLE currency_run_items (
  run_id     uuid NOT NULL REFERENCES currency_runs(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE CASCADE,
  staff_id   uuid REFERENCES users(id) ON DELETE CASCADE,
  before     jsonb NOT NULL,
  after      jsonb NOT NULL,
  CHECK ((product_id IS NULL) <> (staff_id IS NULL))
);
CREATE INDEX currency_run_items_run ON currency_run_items(run_id);
CREATE INDEX currency_run_items_product ON currency_run_items(product_id);
CREATE INDEX currency_run_items_staff ON currency_run_items(staff_id);
