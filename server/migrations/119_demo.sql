-- Демо аккаунты: вымышленные врачи, медцентры и пациенты (решение владельца от 28.12.2026: только с меткой «Демо»).
-- Метка стоит в конце имени и названия товара (« · Демо»), её не теряют и короткие имена. Записаться, написать и купить у них нельзя, проверяет сервер (server/src/demo.js).
ALTER TABLE users ADD COLUMN demo boolean NOT NULL DEFAULT false;
CREATE INDEX users_demo ON users(id) WHERE demo;
-- Демо без метки не бывает, даже если имя меняют в панели.
ALTER TABLE users ADD CONSTRAINT users_demo_mark CHECK (NOT demo OR display_name LIKE '% · Демо');

CREATE OR REPLACE FUNCTION hk_dr_name(n text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN w[2] IS NULL THEN 'Dr ' || coalesce(w[1], '') ELSE 'Dr ' || w[2] || ' ' || w[1] END || CASE WHEN n LIKE '% · Демо' THEN ' · Демо' ELSE '' END
    FROM (SELECT regexp_split_to_array(btrim(regexp_replace(coalesce(n, ''), ' · Демо$', '')), '\s+') AS w) s
$$;
CREATE OR REPLACE FUNCTION hk_first_name(n text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(w[2], ''), nullif(w[1], ''), '') || CASE WHEN n LIKE '% · Демо' THEN ' · Демо' ELSE '' END
    FROM (SELECT regexp_split_to_array(btrim(regexp_replace(coalesce(n, ''), ' · Демо$', '')), '\s+') AS w) s
$$;
