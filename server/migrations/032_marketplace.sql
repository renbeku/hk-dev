-- Маркетплейс: товары и чекапы врачей и медцентров, модерация, заказы.
-- Публиковать могут только врач и медцентр с действующим аккаунтом и возможностью тарифа «marketplace.publish»;
-- сколько товаров — задаёт «marketplace.items». Каждый новый товар и каждое изменение проходят модерацию.
-- Пока изменения опубликованного товара на проверке, покупатели видят прежнюю версию.

INSERT INTO features VALUES ('marketplace.items', 'Сколько товаров можно держать в маркетплейсе', 'int', false) ON CONFLICT DO NOTHING;
INSERT INTO plan_features VALUES ('free','marketplace.items','0'),('light','marketplace.items','10'),('pro','marketplace.items','100') ON CONFLICT DO NOTHING;

-- Действующее значение возможности для аккаунта (как entitlements() на сервере): выключенная платформой — NULL,
-- личное переопределение главнее тарифа. Используется в запросах витрины, чтобы правила были одни везде.
CREATE FUNCTION hk_feature(uid uuid, k text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM platform_settings WHERE key = 'disabled_features' AND jsonb_typeof(value) = 'array' AND value ? k) THEN NULL
    WHEN (SELECT protected AND value_type = 'bool' FROM features WHERE key = k) THEN 'true'::jsonb
    ELSE coalesce(
      (SELECT o.value FROM account_feature_overrides o WHERE o.user_id = uid AND o.feature_key = k AND (o.until IS NULL OR o.until > now())),
      (SELECT pf.value FROM plan_features pf WHERE pf.feature_key = k AND pf.plan_id = coalesce(
        (SELECT s.plan_id FROM subscriptions s WHERE s.user_id = uid AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free')))
  END
$$;

CREATE TABLE products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         text NOT NULL DEFAULT 'product' CHECK (kind IN ('product','checkup')),
  title        text NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  category     text NOT NULL CHECK (length(category) BETWEEN 1 AND 40),
  price        integer NOT NULL CHECK (price BETWEEN 1 AND 100000000),
  old_price    integer CHECK (old_price IS NULL OR old_price > price),
  descr        text NOT NULL DEFAULT '' CHECK (length(descr) <= 3000),
  specs        jsonb NOT NULL DEFAULT '[]',
  in_stock     boolean NOT NULL DEFAULT true,
  delivery     boolean NOT NULL DEFAULT true,
  pickup       boolean NOT NULL DEFAULT true,
  -- pending — новый (или исправленный после отказа/блокировки) товар ждёт проверки; published — в продаже;
  -- rejected — не прошёл проверку; blocked — снят модератором. hidden — продавец сам снял с продажи.
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected','blocked')),
  hidden       boolean NOT NULL DEFAULT false,
  draft        jsonb,          -- изменения опубликованного товара на проверке
  note         text,           -- причина отказа или блокировки
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  decided_at   timestamptz,
  decided_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (delivery OR pickup)
);
CREATE INDEX products_seller ON products(seller_id, created_at);
CREATE INDEX products_live ON products(published_at DESC) WHERE status = 'published' AND NOT hidden;
CREATE INDEX products_queue ON products(submitted_at) WHERE status = 'pending' OR draft IS NOT NULL;

-- Фото товара. Загруженное, но ещё не привязанное фото (product_id IS NULL) стирается через сутки.
-- live — фото текущей версии; фото из изменений на проверке — live = false, пока модератор не одобрит.
CREATE TABLE product_photos (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE CASCADE,
  pos        integer NOT NULL DEFAULT 0,
  mime       text NOT NULL,
  data       bytea NOT NULL,
  live       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_photos_product ON product_photos(product_id, pos);

-- Заказ: один продавец — один заказ. Позиции хранятся снимком (название и цена на момент заказа),
-- поэтому заказ остаётся, даже если товар потом изменили или удалили. Оплата — при получении.
CREATE TABLE orders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  no            integer GENERATED ALWAYS AS IDENTITY (START WITH 10001) UNIQUE,
  buyer_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  seller_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  items         jsonb NOT NULL,
  total         integer NOT NULL CHECK (total >= 0),
  ship          text NOT NULL CHECK (ship IN ('delivery','pickup')),
  addr          text CHECK (addr IS NULL OR length(addr) <= 300),
  comment       text CHECK (comment IS NULL OR length(comment) <= 500),
  status        text NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','sent','ready','done','cancelled')),
  cancel_reason text,
  cancelled_by  text CHECK (cancelled_by IS NULL OR cancelled_by IN ('buyer','seller')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_buyer ON orders(buyer_id, created_at DESC);
CREATE INDEX orders_seller ON orders(seller_id, created_at DESC);

-- Жалоба на товар (кнопка «Пожаловаться» в карточке).
ALTER TABLE complaints DROP CONSTRAINT complaints_target_type_check;
ALTER TABLE complaints ADD CONSTRAINT complaints_target_type_check CHECK (target_type IN ('review','profile','message','content','product'));
