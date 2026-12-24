-- Корзина и избранные товары хранятся в аккаунте и одинаковы на всех устройствах человека (routes/market.js).
CREATE TABLE market_saved (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty        smallint NOT NULL DEFAULT 0 CHECK (qty BETWEEN 0 AND 9),   -- 0: в корзине товара нет
  price      integer,                                                   -- цена, когда человек положил товар или сменил количество
  fav        boolean NOT NULL DEFAULT false,
  cart_at    timestamptz,
  fav_at     timestamptz,
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX market_saved_product ON market_saved(product_id);
