-- A retry of one checkout (possibly with several sellers) must return the original receipt.
-- A rolled-back checkout leaves no intent row. Account deletion removes its receipts.
CREATE TABLE market_order_intents (
  buyer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent_id uuid NOT NULL,
  fingerprint text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_id, intent_id)
);
