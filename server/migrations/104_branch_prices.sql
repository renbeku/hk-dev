-- Цена подписки медцентра зависит от числа филиалов. branches: 0 цена врача; 1, 2 и 3 цена медцентра, где 3 это «три и больше».
ALTER TABLE plan_prices ADD COLUMN branches smallint NOT NULL DEFAULT 0 CHECK (branches BETWEEN 0 AND 3);
ALTER TABLE plan_prices DROP CONSTRAINT plan_prices_pkey, ADD PRIMARY KEY (plan_id, months, branches);
-- До сих пор цена была общей для врачей и медцентров: пока супер админ не поменяет её, все видят прежние числа.
INSERT INTO plan_prices(plan_id, months, amount, branches) SELECT plan_id, months, amount, n FROM plan_prices CROSS JOIN generate_series(1, 3) n WHERE branches = 0;
