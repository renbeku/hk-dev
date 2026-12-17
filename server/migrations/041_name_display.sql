-- Как показывать имя (display_name хранится как «Фамилия Имя Отчество»).
-- Врач везде, кроме своей страницы: «Dr Имя Фамилия». Медцентр — как есть.
-- Пациент: в публичных местах (комментарии, отзывы) — только имя; в переписке, на приёме и в заказе у продавца — полностью.
CREATE OR REPLACE FUNCTION hk_dr_name(n text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN w[2] IS NULL THEN 'Dr ' || coalesce(w[1], '') ELSE 'Dr ' || w[2] || ' ' || w[1] END
    FROM (SELECT regexp_split_to_array(btrim(coalesce(n, '')), '\s+') AS w) s
$$;
CREATE OR REPLACE FUNCTION hk_first_name(n text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(w[2], ''), nullif(w[1], ''), '') FROM (SELECT regexp_split_to_array(btrim(coalesce(n, '')), '\s+') AS w) s
$$;
-- Публичное имя: врач — Dr Имя Фамилия, пациент — только имя, медцентр и остальные — как есть.
CREATE OR REPLACE FUNCTION hk_pub_name(n text, r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE r WHEN 'doctor' THEN hk_dr_name(n) WHEN 'patient' THEN hk_first_name(n) ELSE n END
$$;
-- Имя в переписке, на приёме, в заказе: врач — Dr Имя Фамилия, пациент — полностью.
CREATE OR REPLACE FUNCTION hk_care_name(n text, r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE r WHEN 'doctor' THEN hk_dr_name(n) ELSE n END
$$;
